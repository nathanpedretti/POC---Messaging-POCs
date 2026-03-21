const state = {
  processorBaseUrl: "",
  eventSource: null,
  processorEnabled: true,
  selectedScenario: "workflow"
};

const scenarios = {
  workflow: {
    title: "Service Bus for workflow control",
    summary:
      "This scenario values reliable handoff, controlled retries, and tighter command-style processing.",
    message:
      "Scenario: workflow approval step that must be processed reliably with retries and controlled handling.",
    tags: ["Best fit: Service Bus", "Priority: reliability", "Pattern: command/workflow"],
    outcomes: [
      {
        title: "Service Bus",
        verdict: "best",
        label: "Best fit",
        body: "Strong retry, dead-letter, and queue management features make it the clearest choice for controlled business workflows."
      },
      {
        title: "Storage Queue",
        verdict: "mixed",
        label: "Works, but basic",
        body: "It can buffer the work, but you give up richer broker controls and operational tools that help protect complex workflows."
      },
      {
        title: "Event Grid",
        verdict: "weak",
        label: "Not ideal",
        body: "Event-first fan-out is less natural when the core need is tightly managed command processing with predictable control."
      },
      {
        title: "Event Hubs",
        verdict: "mixed",
        label: "Possible, but stream-first",
        body: "It can carry the event, but the streaming model is usually less direct than queue-based workflow handling for command-style business processes."
      }
    ]
  },
  budget: {
    title: "Storage Queue for cheapest background processing",
    summary:
      "This scenario values low cost and straightforward asynchronous work more than advanced messaging controls.",
    message:
      "Scenario: nightly image resize job where the lowest-cost queue is more important than advanced broker features.",
    tags: ["Best fit: Storage Queue", "Priority: cost", "Pattern: simple background work"],
    outcomes: [
      {
        title: "Storage Queue",
        verdict: "best",
        label: "Best fit",
        body: "This is the leanest option for simple decoupling, making it ideal for budget-sensitive background processing."
      },
      {
        title: "Service Bus",
        verdict: "mixed",
        label: "Overpowered",
        body: "It absolutely works, but you pay more for capabilities that may not add enough value for a simple worker job."
      },
      {
        title: "Event Grid",
        verdict: "weak",
        label: "Wrong shape",
        body: "It is optimized for event routing and notifications, not as the simplest or cheapest way to maintain a work queue."
      },
      {
        title: "Event Hubs",
        verdict: "mixed",
        label: "Works for streams, not ideal for jobs",
        body: "It is better suited to ingestion pipelines than lightweight background task queues, so it usually adds complexity for this use case."
      }
    ]
  },
  fanout: {
    title: "Event Grid for multi-subscriber notifications",
    summary:
      "This scenario values fast event distribution across many downstream consumers rather than single-consumer queue semantics.",
    message:
      "Scenario: order completed event that should notify billing, analytics, and customer notification services at once.",
    tags: ["Best fit: Event Grid", "Priority: fan-out", "Pattern: event-driven integration"],
    outcomes: [
      {
        title: "Event Grid",
        verdict: "best",
        label: "Best fit",
        body: "Publish once and let multiple subscribers react independently, which is exactly where Event Grid is strongest."
      },
      {
        title: "Service Bus",
        verdict: "mixed",
        label: "Possible, but heavier",
        body: "You can model fan-out, but it usually takes more messaging structure and more operational effort than an event router."
      },
      {
        title: "Storage Queue",
        verdict: "weak",
        label: "Poor fit",
        body: "It is best for simple queue consumers, not distributing the same event cleanly across many downstream services."
      },
      {
        title: "Event Hubs",
        verdict: "mixed",
        label: "Good for stream consumers",
        body: "It supports multiple consumers well, but it is stronger for analytics and stream processing than simple webhook-style notification fan-out."
      }
    ]
  },
  streaming: {
    title: "Event Hubs for telemetry and streaming ingest",
    summary:
      "This scenario values durable event streams, replayability, and high-throughput ingest more than queue workflows or webhook distribution.",
    message:
      "Scenario: device telemetry stream where events should be ingested continuously and processed by stream consumers.",
    tags: ["Best fit: Event Hubs", "Priority: throughput", "Pattern: stream ingestion"],
    outcomes: [
      {
        title: "Event Hubs",
        verdict: "best",
        label: "Best fit",
        body: "This is the most natural option when the workload is a stream of events that consumers may process and replay over time."
      },
      {
        title: "Service Bus",
        verdict: "mixed",
        label: "Can work, but queue-first",
        body: "It can carry messages, but it is optimized for brokered workflows rather than high-volume stream ingestion."
      },
      {
        title: "Storage Queue",
        verdict: "weak",
        label: "Too simple for streams",
        body: "It is a great low-cost queue, but not a strong fit for stream-processing patterns and event replay."
      },
      {
        title: "Event Grid",
        verdict: "mixed",
        label: "Different event model",
        body: "It is strong for reactive routing, but not designed as the primary durable event stream for ingestion workloads."
      }
    ]
  },
  outage: {
    title: "Processor outage simulation",
    summary:
      "This scenario highlights what happens when the consumer is unavailable and messages need to survive until recovery.",
    message:
      "Scenario: processor is temporarily down while new requests continue to arrive and must be handled later.",
    tags: ["Best fit: depends on need", "Priority: outage behavior", "Pattern: delayed recovery"],
    outcomes: [
      {
        title: "Service Bus",
        verdict: "best",
        label: "Strongest recovery story",
        body: "This gives the strongest queue-management and recovery tooling when consumers are unavailable and messages must wait safely."
      },
      {
        title: "Storage Queue",
        verdict: "mixed",
        label: "Solid low-cost buffer",
        body: "Messages still wait for the worker to come back, but you have fewer enterprise controls around recovery and investigation."
      },
      {
        title: "Event Grid",
        verdict: "mixed",
        label: "Depends on subscriber behavior",
        body: "It can retry delivery to webhooks, but it is less natural than a queue when the core issue is a paused or unavailable processor."
      },
      {
        title: "Event Hubs",
        verdict: "mixed",
        label: "Stream retention helps",
        body: "The stream can retain events while consumers recover, but recovery behavior depends more on the consumer's reading strategy than with traditional queues."
      }
    ]
  }
};

const dom = {
  publishLog: document.getElementById("publishLog"),
  processedLog: document.getElementById("processedLog"),
  messageText: document.getElementById("messageText"),
  processorStatus: document.getElementById("processor-status"),
  processorToggle: document.getElementById("processorToggle"),
  processorNote: document.getElementById("processorNote"),
  scenarioPicker: document.getElementById("scenarioPicker"),
  scenarioTitle: document.getElementById("scenarioTitle"),
  scenarioSummary: document.getElementById("scenarioSummary"),
  scenarioTags: document.getElementById("scenarioTags"),
  scenarioOutcomes: document.getElementById("scenarioOutcomes"),
  loadScenarioMessage: document.getElementById("loadScenarioMessage"),
  itemTemplate: document.getElementById("itemTemplate"),
  clearPublishes: document.getElementById("clearPublishes"),
  refreshMessages: document.getElementById("refreshMessages"),
  buttons: [...document.querySelectorAll("[data-channel]")],
  scenarioButtons: [...document.querySelectorAll("[data-scenario]")]
};

function renderItem(container, title, payload, timestamp) {
  const fragment = dom.itemTemplate.content.cloneNode(true);
  fragment.querySelector(".item-title").textContent = title;
  fragment.querySelector(".item-time").textContent = new Date(timestamp).toLocaleString();
  fragment.querySelector(".item-body").textContent = JSON.stringify(payload, null, 2);
  container.prepend(fragment);
}

function setProcessorStatus(text, connected = false) {
  dom.processorStatus.textContent = text;
  dom.processorStatus.style.color = connected ? "var(--sage)" : "var(--accent-strong)";
}

function renderScenario() {
  const scenario = scenarios[state.selectedScenario];
  dom.scenarioTitle.textContent = scenario.title;
  dom.scenarioSummary.textContent = scenario.summary;
  dom.scenarioTags.innerHTML = "";
  dom.scenarioOutcomes.innerHTML = "";

  scenario.tags.forEach((tag) => {
    const element = document.createElement("span");
    element.className = "scenario-tag";
    element.textContent = tag;
    dom.scenarioTags.appendChild(element);
  });

  scenario.outcomes.forEach((outcome) => {
    const article = document.createElement("article");
    article.className = "scenario-outcome";
    article.innerHTML = `
      <h3>${outcome.title}</h3>
      <span class="outcome-verdict ${outcome.verdict}">${outcome.label}</span>
      <p>${outcome.body}</p>
    `;
    dom.scenarioOutcomes.appendChild(article);
  });

  dom.scenarioButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.scenario === state.selectedScenario);
  });
}

function renderProcessorState() {
  dom.processorToggle.textContent = state.processorEnabled
    ? "Disable Processor"
    : "Enable Processor";
  dom.processorNote.textContent = state.processorEnabled
    ? "Processor is online. Disable it to simulate a down consumer and observe what changes."
    : "Processor is disabled. New messages can still be published, but processing and UI updates will pause.";
}

async function loadConfig() {
  const response = await fetch("/api/config");
  const config = await response.json();
  state.processorBaseUrl = config.processorBaseUrl;
}

async function loadProcessorState() {
  if (!state.processorBaseUrl) {
    return;
  }

  const response = await fetch(`${state.processorBaseUrl}/api/processor-state`);
  const payload = await response.json();
  state.processorEnabled = payload.enabled;
  renderProcessorState();
}

async function loadMessages() {
  if (!state.processorBaseUrl) {
    return;
  }

  const response = await fetch(`${state.processorBaseUrl}/api/messages`);
  const messages = await response.json();
  dom.processedLog.innerHTML = "";

  messages
    .sort((left, right) => new Date(right.processedAt) - new Date(left.processedAt))
    .forEach((message) => {
      renderItem(dom.processedLog, message.channel, message, message.processedAt);
    });
}

function connectStream() {
  if (!state.processorBaseUrl) {
    setProcessorStatus("Processor URL not configured");
    return;
  }

  state.eventSource = new EventSource(`${state.processorBaseUrl}/api/stream`);

  state.eventSource.onopen = () => {
    setProcessorStatus("Processor connected", true);
  };

  state.eventSource.onmessage = (event) => {
    const message = JSON.parse(event.data);
    renderItem(dom.processedLog, message.channel, message, message.processedAt);
  };

  state.eventSource.addEventListener("processor-state", (event) => {
    const payload = JSON.parse(event.data);
    state.processorEnabled = payload.enabled;
    renderProcessorState();
  });

  state.eventSource.onerror = () => {
    setProcessorStatus("Processor disconnected");
  };
}

async function toggleProcessor() {
  dom.processorToggle.disabled = true;

  try {
    const response = await fetch(`${state.processorBaseUrl}/api/processor-state`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        enabled: !state.processorEnabled
      })
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Processor toggle failed");
    }

    state.processorEnabled = payload.enabled;
    renderProcessorState();
  } catch (error) {
    renderItem(
      dom.publishLog,
      "processor toggle error",
      { error: error.message },
      new Date().toISOString()
    );
  } finally {
    dom.processorToggle.disabled = false;
  }
}

async function publishMessage(channel, button) {
  button.disabled = true;

  try {
    const response = await fetch(`/api/publish/${channel}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text: dom.messageText.value.trim()
      })
    });

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.details || payload.error || "Request failed");
    }

    renderItem(dom.publishLog, `${channel} publish`, payload, new Date().toISOString());
  } catch (error) {
    renderItem(
      dom.publishLog,
      `${channel} publish error`,
      { error: error.message },
      new Date().toISOString()
    );
  } finally {
    button.disabled = false;
  }
}

dom.buttons.forEach((button) => {
  button.addEventListener("click", () => publishMessage(button.dataset.channel, button));
});

dom.clearPublishes.addEventListener("click", () => {
  dom.publishLog.innerHTML = "";
});

dom.refreshMessages.addEventListener("click", () => {
  loadMessages().catch((error) => {
    renderItem(
      dom.processedLog,
      "refresh error",
      { error: error.message },
      new Date().toISOString()
    );
  });
});

dom.processorToggle.addEventListener("click", () => {
  toggleProcessor();
});

dom.scenarioButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.selectedScenario = button.dataset.scenario;
    renderScenario();
  });
});

dom.loadScenarioMessage.addEventListener("click", () => {
  dom.messageText.value = scenarios[state.selectedScenario].message;
});

window.addEventListener("load", async () => {
  try {
    renderScenario();
    await loadConfig();
    await loadProcessorState();
    await loadMessages();
    connectStream();
  } catch (error) {
    setProcessorStatus(`Processor error: ${error.message}`);
  }
});
