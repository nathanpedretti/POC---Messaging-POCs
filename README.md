# Azure Messaging Comparison POC

This proof of concept compares four Azure messaging options with the same user flow:

1. A user presses a button in the UI.
2. The trigger microservice publishes a message to Azure Service Bus, Azure Storage Queues, Azure Event Grid, or Azure Event Hubs.
3. The processor microservice receives the message, stores it in a database table, and pushes the result to the UI.

The implementation is JavaScript/Node throughout, and the infrastructure is defined in Bicep.

## Architecture

- `apps/trigger-service`: serves the UI and publishes messages to Azure messaging services.
- `apps/processor-service`: processes messages from each service, stores them, and streams updates with Server-Sent Events.
- Azure Service Bus Basic: one queue for request messages.
- Azure Storage Account Standard LRS:
  - one queue for request messages
  - one table for persisted messages
- Azure Event Grid Basic: one custom topic and one webhook subscription.
- Azure Event Hubs Basic: one namespace, one hub, and one consumer group.
  - uses the built-in `$Default` consumer group to stay on the Basic tier
- Azure Container Apps Consumption: lowest-friction low-cost hosting for both Node microservices.
- Container Apps are configured with `minReplicas: 0` so the services can scale down when idle.

## Lowest-cost Azure choices

This POC intentionally uses lower-cost options:

- Service Bus `Basic` namespace
- Storage account `Standard_LRS`
- Event Grid custom topic `Basic`
- Event Hubs namespace `Basic`
- Container Apps on consumption
- Azure Table Storage instead of a higher-cost relational database

## Repository layout

- `apps/trigger-service`
- `apps/processor-service`
- `infra/main.bicep`
- `infra/apps.bicep`
- `scripts/deploy.sh`
- `.github/workflows/deploy-azure.yml`

## Local development

Node is not installed in the current workspace environment, so the repo is scaffolded but not executed here.

Once Node.js 20+ is installed:

```bash
npm install
```

Start the processor:

```bash
npm run start:processor
```

Start the trigger service:

```bash
npm run start:trigger
```

### Local-only mode

If no Azure connection information is configured:

- the trigger service will return mock publish acknowledgements
- the processor service will use in-memory storage
- the UI can still connect, but end-to-end delivery requires Azure messaging resources

## Required environment variables

### Trigger service

Copy these into the Container App or local environment:

```bash
PORT=3000
PROCESSOR_BASE_URL=http://localhost:4000
SERVICEBUS_CONNECTION_STRING=
SERVICEBUS_QUEUE_NAME=comparison-requests
STORAGE_ACCOUNT_CONNECTION_STRING=
STORAGE_QUEUE_NAME=comparison-requests
EVENTHUB_CONNECTION_STRING=
EVENTHUB_NAME=comparison-stream
EVENTGRID_TOPIC_ENDPOINT=
EVENTGRID_TOPIC_KEY=
EVENTGRID_TOPIC_NAME=comparison-topic
```

### Processor service

```bash
PORT=4000
UI_ORIGIN=http://localhost:3000
SERVICEBUS_CONNECTION_STRING=
SERVICEBUS_QUEUE_NAME=comparison-requests
STORAGE_ACCOUNT_CONNECTION_STRING=
STORAGE_QUEUE_NAME=comparison-requests
EVENTHUB_CONNECTION_STRING=
EVENTHUB_NAME=comparison-stream
EVENTHUB_CONSUMER_GROUP=$Default
TABLE_NAME=MessageAudit
EVENTGRID_WEBHOOK_PATH=/api/eventgrid/webhook
POLLING_INTERVAL_MS=2500
```

## Azure deployment

The Bicep foundation deployment creates:

- resource names with a short suffix
- Azure Container Registry Basic
- storage queue and table
- service bus namespace and queue
- event hubs namespace and hub, using the built-in `$Default` consumer group
- event grid topic
- container apps environment

The app deployment creates:

- trigger and processor container apps
- event grid subscription to the processor webhook

### One-command CLI deployment

This repo now supports a two-phase automated deployment:

1. Deploy the low-cost Azure foundation resources, including ACR.
2. Build both container images in Azure Container Registry with `az acr build`.
3. Deploy the Container Apps and Event Grid subscription after the images exist.

Example:

```bash
./scripts/deploy.sh <resource-group> <location> <suffix> [image-tag]
```

Concrete example:

```bash
./scripts/deploy.sh rg-messaging-poc eastus msgpoc01 v1
```

This script requires:

- Azure CLI
- the `containerapp` Azure CLI extension
- an authenticated Azure session with permission to create resource groups, deploy ARM/Bicep templates, and run ACR builds

### GitHub Actions deployment

There is also a manual deployment workflow at [.github/workflows/deploy-azure.yml](/Users/nathanpedretti/Documents/Code/POC%20-%20Messaging%20POCs/.github/workflows/deploy-azure.yml).

Before using it, add these GitHub repository secrets:

- `AZURE_CLIENT_ID`
- `AZURE_TENANT_ID`
- `AZURE_SUBSCRIPTION_ID`

These are intended for Azure federated identity with `azure/login`. After that, run the workflow manually and provide:

- resource group
- Azure location
- naming suffix
- image tag

### Deployment behavior

- Images are built remotely in ACR, so local Docker is not required.
- Both Container Apps are configured to scale to zero when idle.
- The processor app can scale from queue backlog for Service Bus and Storage Queue traffic.
- Event Grid delivery uses a webhook subscription to the processor service after the app is deployed.

## Notes

- The processor exposes `/api/messages` for history and `/api/stream` for live updates.
- Event Grid webhook validation is implemented in the processor service.
- The UI displays publish acknowledgements and processed messages side by side so you can compare behavior.
- This environment did not have `node` or `npm` installed, so I performed a static verification pass rather than a live runtime test.
