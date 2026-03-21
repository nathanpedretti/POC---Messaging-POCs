const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { AzureKeyCredential } = require("@azure/core-auth");
const { EventHubProducerClient } = require("@azure/event-hubs");
const { ServiceBusClient } = require("@azure/service-bus");
const { QueueClient } = require("@azure/storage-queue");
const { EventGridPublisherClient } = require("@azure/eventgrid");

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 3000);
const processorBaseUrl = process.env.PROCESSOR_BASE_URL || "http://localhost:4000";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function createBaseMessage(channel, payload = {}) {
  return {
    id: crypto.randomUUID(),
    channel,
    text: payload.text || `Sample ${channel} message`,
    requestedAt: new Date().toISOString(),
    metadata: payload.metadata || {},
    source: "trigger-service"
  };
}

function createAzureClients() {
  const serviceBusConnection = process.env.SERVICEBUS_CONNECTION_STRING;
  const serviceBusQueueName = process.env.SERVICEBUS_QUEUE_NAME || "comparison-requests";
  const storageConnection = process.env.STORAGE_ACCOUNT_CONNECTION_STRING;
  const storageQueueName = process.env.STORAGE_QUEUE_NAME || "comparison-requests";
  const eventHubConnection = process.env.EVENTHUB_CONNECTION_STRING;
  const eventHubName = process.env.EVENTHUB_NAME || "comparison-stream";
  const eventGridEndpoint = process.env.EVENTGRID_TOPIC_ENDPOINT;
  const eventGridKey = process.env.EVENTGRID_TOPIC_KEY;

  const clients = {
    serviceBusQueueName,
    storageQueueName,
    eventHubName
  };

  if (serviceBusConnection) {
    clients.serviceBus = new ServiceBusClient(serviceBusConnection);
  }

  if (storageConnection) {
    clients.storageQueue = new QueueClient(storageConnection, storageQueueName);
  }

  if (eventHubConnection) {
    clients.eventHub = new EventHubProducerClient(eventHubConnection, eventHubName);
  }

  if (eventGridEndpoint && eventGridKey) {
    clients.eventGrid = new EventGridPublisherClient(
      eventGridEndpoint,
      "EventGrid",
      new AzureKeyCredential(eventGridKey)
    );
  }

  return clients;
}

const azure = createAzureClients();

async function publishToServiceBus(message) {
  if (!azure.serviceBus) {
    return { simulated: true, transport: "servicebus", messageId: message.id };
  }

  const sender = azure.serviceBus.createSender(azure.serviceBusQueueName);

  try {
    await sender.sendMessages({
      body: message,
      contentType: "application/json",
      messageId: message.id,
      subject: "comparison.servicebus"
    });
  } finally {
    await sender.close();
  }

  return { simulated: false, transport: "servicebus", messageId: message.id };
}

async function publishToStorageQueue(message) {
  if (!azure.storageQueue) {
    return { simulated: true, transport: "storagequeue", messageId: message.id };
  }

  await azure.storageQueue.createIfNotExists();
  await azure.storageQueue.sendMessage(JSON.stringify(message));

  return { simulated: false, transport: "storagequeue", messageId: message.id };
}

async function publishToEventGrid(message) {
  if (!azure.eventGrid) {
    return { simulated: true, transport: "eventgrid", messageId: message.id };
  }

  await azure.eventGrid.send([
    {
      id: message.id,
      eventType: "Comparison.Requested",
      subject: `comparison/${message.channel}`,
      eventTime: new Date(),
      dataVersion: "1.0",
      data: message
    }
  ]);

  return { simulated: false, transport: "eventgrid", messageId: message.id };
}

async function publishToEventHub(message) {
  if (!azure.eventHub) {
    return { simulated: true, transport: "eventhub", messageId: message.id };
  }

  const batch = await azure.eventHub.createBatch();

  if (!batch.tryAdd({ body: message })) {
    throw new Error("Event Hub batch is full for the message payload");
  }

  await azure.eventHub.sendBatch(batch);

  return { simulated: false, transport: "eventhub", messageId: message.id };
}

async function forwardSimulatedMessage(channel, message) {
  const response = await fetch(`${processorBaseUrl}/api/simulate/${channel}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(message)
  });

  if (!response.ok) {
    const payload = await response.text();
    throw new Error(`Failed to forward simulated ${channel} message: ${payload}`);
  }

  return response.json();
}

const publishers = {
  servicebus: publishToServiceBus,
  storagequeue: publishToStorageQueue,
  eventgrid: publishToEventGrid,
  eventhub: publishToEventHub
};

app.get("/api/config", (_req, res) => {
  res.json({
    processorBaseUrl,
    channels: ["servicebus", "storagequeue", "eventgrid", "eventhub"]
  });
});

app.post("/api/publish/:channel", async (req, res) => {
  const { channel } = req.params;
  const publisher = publishers[channel];

  if (!publisher) {
    return res.status(404).json({ error: `Unknown channel: ${channel}` });
  }

  const message = createBaseMessage(channel, req.body);

  try {
    const result = await publisher(message);

    if (result.simulated) {
      await forwardSimulatedMessage(channel, message);
    }

    return res.status(202).json({
      status: "accepted",
      channel,
      publishResult: result,
      message
    });
  } catch (error) {
    console.error(`Failed to publish ${channel} message`, error);
    return res.status(500).json({
      error: `Failed to publish ${channel} message`,
      details: error.message
    });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(port, () => {
  console.log(`Trigger service listening on port ${port}`);
});
