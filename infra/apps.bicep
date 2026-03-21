@description('Azure region for the app resources.')
param location string = resourceGroup().location

@description('Short suffix to make resource names unique.')
param suffix string

@description('Container image tag to deploy.')
param imageTag string = 'latest'

@description('Target port for the trigger container.')
param triggerPort int = 3000

@description('Target port for the processor container.')
param processorPort int = 4000

@description('Container CPU allocation.')
param containerCpu string = '0.5'

@description('Container memory allocation.')
param containerMemory string = '1Gi'

var acrName = toLower(replace('acr${suffix}msgpoc', '-', ''))
var storageAccountName = toLower('msg${suffix}store')
var serviceBusNamespaceName = 'sb-${suffix}'
var serviceBusQueueName = 'comparison-requests'
var eventHubNamespaceName = 'eh-${suffix}'
var eventHubName = 'comparison-stream'
var eventHubConsumerGroupName = '$Default'
var storageQueueName = 'comparison-requests'
var tableName = 'MessageAudit'
var containerAppsEnvironmentName = 'cae-${suffix}'
var triggerAppName = 'ca-trigger-${suffix}'
var processorAppName = 'ca-processor-${suffix}'

resource storageAccount 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: storageAccountName
}

resource serviceBusNamespace 'Microsoft.ServiceBus/namespaces@2023-01-01-preview' existing = {
  name: serviceBusNamespaceName
}

resource serviceBusRootKey 'Microsoft.ServiceBus/namespaces/AuthorizationRules@2021-11-01' existing = {
  name: '${serviceBusNamespace.name}/RootManageSharedAccessKey'
}

resource eventHubNamespace 'Microsoft.EventHub/namespaces@2024-01-01' existing = {
  name: eventHubNamespaceName
}

resource eventHubRootKey 'Microsoft.EventHub/namespaces/AuthorizationRules@2024-01-01' existing = {
  name: '${eventHubNamespace.name}/RootManageSharedAccessKey'
}

resource eventGridTopic 'Microsoft.EventGrid/topics@2023-12-15-preview' existing = {
  name: 'egt-${suffix}'
}

resource containerRegistry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: acrName
}

resource containerAppsEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: containerAppsEnvironmentName
}

var storageKeys = listKeys(storageAccount.id, storageAccount.apiVersion)
var storageConnectionString = 'DefaultEndpointsProtocol=https;AccountName=${storageAccount.name};AccountKey=${storageKeys.keys[0].value};EndpointSuffix=${environment().suffixes.storage}'
var serviceBusKeys = listKeys(serviceBusRootKey.id, serviceBusRootKey.apiVersion)
var serviceBusConnectionString = serviceBusKeys.primaryConnectionString
var eventHubKeys = listKeys(eventHubRootKey.id, eventHubRootKey.apiVersion)
var eventHubConnectionString = eventHubKeys.primaryConnectionString
var eventGridKeys = listKeys(eventGridTopic.id, eventGridTopic.apiVersion)
var registryCredentials = listCredentials(containerRegistry.id, containerRegistry.apiVersion)
var triggerImage = '${containerRegistry.properties.loginServer}/azure-messaging-comparison/trigger-service:${imageTag}'
var processorImage = '${containerRegistry.properties.loginServer}/azure-messaging-comparison/processor-service:${imageTag}'

resource processorApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: processorAppName
  location: location
  properties: {
    managedEnvironmentId: containerAppsEnvironment.id
    configuration: {
      ingress: {
        external: true
        targetPort: processorPort
        transport: 'auto'
      }
      registries: [
        {
          server: containerRegistry.properties.loginServer
          username: registryCredentials.username
          passwordSecretRef: 'acr-password'
        }
      ]
      secrets: [
        {
          name: 'storage-connection'
          value: storageConnectionString
        }
        {
          name: 'servicebus-connection'
          value: serviceBusConnectionString
        }
        {
          name: 'eventhub-connection'
          value: eventHubConnectionString
        }
        {
          name: 'acr-password'
          value: registryCredentials.passwords[0].value
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'processor-service'
          image: processorImage
          env: [
            {
              name: 'PORT'
              value: string(processorPort)
            }
            {
              name: 'UI_ORIGIN'
              value: '*'
            }
            {
              name: 'SERVICEBUS_QUEUE_NAME'
              value: serviceBusQueueName
            }
            {
              name: 'STORAGE_QUEUE_NAME'
              value: storageQueueName
            }
            {
              name: 'EVENTHUB_NAME'
              value: eventHubName
            }
            {
              name: 'EVENTHUB_CONSUMER_GROUP'
              value: eventHubConsumerGroupName
            }
            {
              name: 'TABLE_NAME'
              value: tableName
            }
            {
              name: 'EVENTGRID_WEBHOOK_PATH'
              value: '/api/eventgrid/webhook'
            }
            {
              name: 'STORAGE_ACCOUNT_CONNECTION_STRING'
              secretRef: 'storage-connection'
            }
            {
              name: 'SERVICEBUS_CONNECTION_STRING'
              secretRef: 'servicebus-connection'
            }
            {
              name: 'EVENTHUB_CONNECTION_STRING'
              secretRef: 'eventhub-connection'
            }
          ]
          resources: {
            cpu: json(containerCpu)
            memory: containerMemory
          }
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 1
        rules: [
          {
            name: 'servicebus-queue'
            custom: {
              type: 'azure-servicebus'
              metadata: {
                queueName: serviceBusQueueName
                messageCount: '1'
              }
              auth: [
                {
                  secretRef: 'servicebus-connection'
                  triggerParameter: 'connection'
                }
              ]
            }
          }
          {
            name: 'storage-queue'
            custom: {
              type: 'azure-queue'
              metadata: {
                accountName: storageAccount.name
                queueName: storageQueueName
                queueLength: '1'
              }
              auth: [
                {
                  secretRef: 'storage-connection'
                  triggerParameter: 'connection'
                }
              ]
            }
          }
          {
            name: 'eventhub-stream'
            custom: {
              type: 'azure-eventhub'
              metadata: {
                consumerGroup: eventHubConsumerGroupName
                eventHubName: eventHubName
                unprocessedEventThreshold: '1'
              }
              auth: [
                {
                  secretRef: 'eventhub-connection'
                  triggerParameter: 'connection'
                }
              ]
            }
          }
        ]
      }
    }
  }
}

resource triggerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: triggerAppName
  location: location
  properties: {
    managedEnvironmentId: containerAppsEnvironment.id
    configuration: {
      ingress: {
        external: true
        targetPort: triggerPort
        transport: 'auto'
      }
      registries: [
        {
          server: containerRegistry.properties.loginServer
          username: registryCredentials.username
          passwordSecretRef: 'acr-password'
        }
      ]
      secrets: [
        {
          name: 'storage-connection'
          value: storageConnectionString
        }
        {
          name: 'servicebus-connection'
          value: serviceBusConnectionString
        }
        {
          name: 'eventhub-connection'
          value: eventHubConnectionString
        }
        {
          name: 'eventgrid-key'
          value: eventGridKeys.key1
        }
        {
          name: 'acr-password'
          value: registryCredentials.passwords[0].value
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'trigger-service'
          image: triggerImage
          env: [
            {
              name: 'PORT'
              value: string(triggerPort)
            }
            {
              name: 'PROCESSOR_BASE_URL'
              value: 'https://${processorApp.properties.configuration.ingress.fqdn}'
            }
            {
              name: 'SERVICEBUS_QUEUE_NAME'
              value: serviceBusQueueName
            }
            {
              name: 'STORAGE_QUEUE_NAME'
              value: storageQueueName
            }
            {
              name: 'EVENTHUB_NAME'
              value: eventHubName
            }
            {
              name: 'EVENTGRID_TOPIC_NAME'
              value: eventGridTopic.name
            }
            {
              name: 'EVENTGRID_TOPIC_ENDPOINT'
              value: eventGridTopic.properties.endpoint
            }
            {
              name: 'STORAGE_ACCOUNT_CONNECTION_STRING'
              secretRef: 'storage-connection'
            }
            {
              name: 'SERVICEBUS_CONNECTION_STRING'
              secretRef: 'servicebus-connection'
            }
            {
              name: 'EVENTHUB_CONNECTION_STRING'
              secretRef: 'eventhub-connection'
            }
            {
              name: 'EVENTGRID_TOPIC_KEY'
              secretRef: 'eventgrid-key'
            }
          ]
          resources: {
            cpu: json(containerCpu)
            memory: containerMemory
          }
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 1
      }
    }
  }
}

resource eventSubscription 'Microsoft.EventGrid/topics/eventSubscriptions@2023-12-15-preview' = {
  name: '${eventGridTopic.name}/processor-webhook'
  properties: {
    destination: {
      endpointType: 'WebHook'
      properties: {
        endpointUrl: 'https://${processorApp.properties.configuration.ingress.fqdn}/api/eventgrid/webhook'
        maxEventsPerBatch: 1
        preferredBatchSizeInKilobytes: 64
      }
    }
    filter: {
      isSubjectCaseSensitive: false
      includedEventTypes: [
        'Comparison.Requested'
      ]
    }
    eventDeliverySchema: 'EventGridSchema'
    retryPolicy: {
      maxDeliveryAttempts: 30
      eventTimeToLiveInMinutes: 1440
    }
  }
  dependsOn: [
    processorApp
  ]
}

output triggerUrl string = 'https://${triggerApp.properties.configuration.ingress.fqdn}'
output processorUrl string = 'https://${processorApp.properties.configuration.ingress.fqdn}'
