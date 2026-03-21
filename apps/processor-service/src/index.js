const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { TableClient } = require("@azure/data-tables");
const { EventHubConsumerClient } = require("@azure/event-hubs");
const { QueueClient } = require("@azure/storage-queue");
const { ServiceBusClient } = require("@azure/service-bus");

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 4000);
const pollingIntervalMs = Number(process.env.POLLING_INTERVAL_MS || 2500);
const eventGridWebhookPath = process.env.EVENTGRID_WEBHOOK_PATH || "/api/eventgrid/webhook";
const uiOrigin = process.env.UI_ORIGIN || "*";

app.use(cors({ origin: uiOrigin === "*" ? true : uiOrigin }));
app.use(express.json());

const sseClients = new Set();
const memoryStore = [];
const inFlightIds = new Set();
const processorState = {
  enabled: true
};
let eventHubSubscription = null;

async function ensureTableExists(tableClient) {
  try {
    await tableClient.createTable();
  } catch (error) {
    if (error.statusCode !== 409) {
      throw error;
    }
  }
}

function createRepository() {
  const connectionString = process.env.STORAGE_ACCOUNT_CONNECTION_STRING;
  const tableName = process.env.TABLE_NAME || "MessageAudit";

  if (!connectionString) {
    return {
      kind: "memory",
      async save(record) {
        memoryStore.unshift(record);
      },
      async list() {
        return [...memoryStore];
      }
    };
  }

  const tableClient = TableClient.fromConnectionString(connectionString, tableName);

  return {
    kind: "table",
    async save(record) {
      await ensureTableExists(tableClient);
      await tableClient.upsertEntity({
        partitionKey: record.channel,
        rowKey: record.id,
        ...record
      });
    },
    async list() {
      await ensureTableExists(tableClient);
      const entities = [];
      for await (const entity of tableClient.listEntities()) {
        entities.push(entity);
      }
      return entities.sort((left, right) => {
        return new Date(right.processedAt) - new Date(left.processedAt);
      });
    }
  };
}

function createMessagingClients() {
  const serviceBusConnection = process.env.SERVICEBUS_CONNECTION_STRING;
  const serviceBusQueueName = process.env.SERVICEBUS_QUEUE_NAME || "comparison-requests";
  const storageConnection = process.env.STORAGE_ACCOUNT_CONNECTION_STRING;
  const storageQueueName = process.env.STORAGE_QUEUE_NAME || "comparison-requests";
  const eventHubConnection = process.env.EVENTHUB_CONNECTION_STRING;
  const eventHubName = process.env.EVENTHUB_NAME || "comparison-stream";
  const eventHubConsumerGroup = process.env.EVENTHUB_CONSUMER_GROUP || "$Default";

  return {
    serviceBusQueueName,
    storageQueueName,
    eventHubName,
    eventHubConsumerGroup,
    serviceBus: serviceBusConnection ? new ServiceBusClient(serviceBusConnection) : null,
    storageQueue: storageConnection ? new QueueClient(storageConnection, storageQueueName) : null,
    eventHub: eventHubConnection
      ? new EventHubConsumerClient(eventHubConsumerGroup, eventHubConnection, eventHubName)
      : null
  };
}

const repository = createRepository();
const messaging = createMessagingClients();

function broadcast(record) {
  const data = `data: ${JSON.stringify(record)}\n\n`;
  sseClients.forEach((client) => {
    client.write(data);
  });
}

function broadcastProcessorState() {
  const data = `event: processor-state\ndata: ${JSON.stringify(processorState)}\n\n`;
  sseClients.forEach((client) => {
    client.write(data);
  });
}

function syncEventHubSubscription() {
  if (!messaging.eventHub) {
    return;
  }

  if (processorState.enabled && !eventHubSubscription) {
    eventHubSubscription = messaging.eventHub.subscribe(
      {
        processEvents: async (events) => {
          for (const event of events) {
            await persistMessage("eventhub", event.body);
          }
        },
        processError: async (error) => {
          console.error("Failed to process Event Hub events", error);
        }
      },
      {
        startPosition: {
          enqueuedOn: new Date()
        }
      }
    );
    return;
  }

  if (!processorState.enabled && eventHubSubscription) {
    eventHubSubscription.close().catch((error) => {
      console.error("Failed to close Event Hub subscription", error);
    });
    eventHubSubscription = null;
  }
}

async function persistMessage(channel, incomingMessage) {
  if (!incomingMessage || !incomingMessage.id) {
    return null;
  }

  if (inFlightIds.has(incomingMessage.id)) {
    return null;
  }

  inFlightIds.add(incomingMessage.id);

  try {
    const record = {
      id: incomingMessage.id,
      channel,
      text: incomingMessage.text || "",
      requestedAt: incomingMessage.requestedAt || new Date().toISOString(),
      processedAt: new Date().toISOString(),
      processor: "processor-service",
      metadata: JSON.stringify(incomingMessage.metadata || {})
    };

    await repository.save(record);
    broadcast(record);
    return record;
  } finally {
    setTimeout(() => inFlightIds.delete(incomingMessage.id), 15000);
  }
}

async function pollStorageQueue() {
  if (!messaging.storageQueue || !processorState.enabled) {
    return;
  }

  await messaging.storageQueue.createIfNotExists();
  const response = await messaging.storageQueue.receiveMessages({
    numberOfMessages: 10,
    visibilityTimeout: 30
  });

  for (const message of response.receivedMessageItems) {
    try {
      const parsed = JSON.parse(message.messageText);
      await persistMessage("storagequeue", parsed);
      await messaging.storageQueue.deleteMessage(message.messageId, message.popReceipt);
    } catch (error) {
      console.error("Failed to process storage queue message", error);
    }
  }
}

async function pollServiceBus() {
  if (!messaging.serviceBus || !processorState.enabled) {
    return;
  }

  const receiver = messaging.serviceBus.createReceiver(messaging.serviceBusQueueName, {
    receiveMode: "peekLock"
  });

  try {
    const messages = await receiver.receiveMessages(10, { maxWaitTimeInMs: 1000 });

    for (const message of messages) {
      try {
        await persistMessage("servicebus", message.body);
        await receiver.completeMessage(message);
      } catch (error) {
        console.error("Failed to process service bus message", error);
        await receiver.abandonMessage(message);
      }
    }
  } finally {
    await receiver.close();
  }
}

function startPollingLoop(task, label) {
  const tick = async () => {
    try {
      await task();
    } catch (error) {
      console.error(`Polling error for ${label}`, error);
    } finally {
      setTimeout(tick, pollingIntervalMs);
    }
  };

  tick();
}

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    storage: repository.kind,
    processorEnabled: processorState.enabled
  });
});

app.get("/api/processor-state", (_req, res) => {
  res.json(processorState);
});

app.post("/api/processor-state", (req, res) => {
  processorState.enabled = Boolean(req.body?.enabled);
  syncEventHubSubscription();
  broadcastProcessorState();
  res.json(processorState);
});

app.get("/api/messages", async (_req, res) => {
  try {
    const messages = await repository.list();
    res.json(messages);
  } catch (error) {
    console.error("Failed to list messages", error);
    res.status(500).json({ error: "Failed to list messages", details: error.message });
  }
});

app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  res.write("retry: 3000\n\n");
  res.write(`event: processor-state\ndata: ${JSON.stringify(processorState)}\n\n`);
  sseClients.add(res);

  req.on("close", () => {
    sseClients.delete(res);
  });
});

app.post("/api/simulate/:channel", async (req, res) => {
  try {
    if (!processorState.enabled) {
      return res.status(503).json({ error: "Processor is disabled" });
    }

    const { channel } = req.params;

    if (!["servicebus", "storagequeue", "eventgrid", "eventhub"].includes(channel)) {
      return res.status(404).json({ error: `Unknown channel: ${channel}` });
    }

    const record = await persistMessage(channel, req.body);
    return res.status(202).json({ status: "accepted", record });
  } catch (error) {
    console.error("Failed to process simulated message", error);
    return res.status(500).json({ error: "Failed to process simulated message" });
  }
});

app.post(eventGridWebhookPath, async (req, res) => {
  try {
    if (!processorState.enabled) {
      return res.status(503).json({ error: "Processor is disabled" });
    }

    const events = Array.isArray(req.body) ? req.body : [req.body];

    for (const event of events) {
      if (event.eventType === "Microsoft.EventGrid.SubscriptionValidationEvent") {
        return res.json({
          validationResponse: event.data.validationCode
        });
      }

      if (event.eventType === "Comparison.Requested") {
        await persistMessage("eventgrid", event.data);
      }
    }

    return res.status(200).json({ status: "accepted" });
  } catch (error) {
    console.error("Failed to process Event Grid webhook", error);
    return res.status(500).json({ error: "Failed to process Event Grid webhook" });
  }
});

app.listen(port, () => {
  console.log(`Processor service listening on port ${port}`);

  if (messaging.serviceBus) {
    startPollingLoop(pollServiceBus, "service bus");
  }

  if (messaging.storageQueue) {
    startPollingLoop(pollStorageQueue, "storage queue");
  }

  if (messaging.eventHub) {
    syncEventHubSubscription();
  }
});
