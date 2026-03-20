#!/usr/bin/env bash

set -euo pipefail

RESOURCE_GROUP="${1:?Usage: ./scripts/deploy.sh <resource-group> <location> <suffix> [image-tag] }"
LOCATION="${2:?Usage: ./scripts/deploy.sh <resource-group> <location> <suffix> [image-tag] }"
SUFFIX="${3:?Usage: ./scripts/deploy.sh <resource-group> <location> <suffix> [image-tag] }"
IMAGE_TAG="${4:-latest}"

az group create \
  --name "$RESOURCE_GROUP" \
  --location "$LOCATION"

az extension add \
  --name containerapp \
  --upgrade \
  --only-show-errors

az deployment group create \
  --name foundation \
  --resource-group "$RESOURCE_GROUP" \
  --template-file infra/main.bicep \
  --parameters suffix="$SUFFIX" location="$LOCATION"

ACR_NAME="$(az deployment group show \
  --resource-group "$RESOURCE_GROUP" \
  --name foundation \
  --query properties.outputs.acrName.value \
  --output tsv)"

ACR_LOGIN_SERVER="$(az deployment group show \
  --resource-group "$RESOURCE_GROUP" \
  --name foundation \
  --query properties.outputs.acrLoginServer.value \
  --output tsv)"

az acr build \
  --registry "$ACR_NAME" \
  --image "azure-messaging-comparison/trigger-service:${IMAGE_TAG}" \
  --file apps/trigger-service/Dockerfile \
  .

az acr build \
  --registry "$ACR_NAME" \
  --image "azure-messaging-comparison/processor-service:${IMAGE_TAG}" \
  --file apps/processor-service/Dockerfile \
  .

az deployment group create \
  --resource-group "$RESOURCE_GROUP" \
  --name apps \
  --template-file infra/apps.bicep \
  --parameters suffix="$SUFFIX" location="$LOCATION" imageTag="$IMAGE_TAG"

TRIGGER_URL="$(az deployment group show \
  --resource-group "$RESOURCE_GROUP" \
  --name apps \
  --query properties.outputs.triggerUrl.value \
  --output tsv)"

PROCESSOR_URL="$(az deployment group show \
  --resource-group "$RESOURCE_GROUP" \
  --name apps \
  --query properties.outputs.processorUrl.value \
  --output tsv)"

printf 'ACR login server: %s\n' "$ACR_LOGIN_SERVER"
printf 'Trigger URL: %s\n' "$TRIGGER_URL"
printf 'Processor URL: %s\n' "$PROCESSOR_URL"
