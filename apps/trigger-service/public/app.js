const state = {
  processorBaseUrl: "",
  eventSource: null
};

const dom = {
  publishLog: document.getElementById("publishLog"),
  processedLog: document.getElementById("processedLog"),
  messageText: document.getElementById("messageText"),
  processorStatus: document.getElementById("processor-status"),
  itemTemplate: document.getElementById("itemTemplate"),
  clearPublishes: document.getElementById("clearPublishes"),
  refreshMessages: document.getElementById("refreshMessages"),
  buttons: [...document.querySelectorAll("[data-channel]")]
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

async function loadConfig() {
  const response = await fetch("/api/config");
  const config = await response.json();
  state.processorBaseUrl = config.processorBaseUrl;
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

  state.eventSource.onerror = () => {
    setProcessorStatus("Processor disconnected");
  };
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

window.addEventListener("load", async () => {
  try {
    await loadConfig();
    await loadMessages();
    connectStream();
  } catch (error) {
    setProcessorStatus(`Processor error: ${error.message}`);
  }
});

