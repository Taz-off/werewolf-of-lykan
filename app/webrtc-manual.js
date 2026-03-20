(function () {
const SIGNAL_PREFIX = "LYKAN1:";
const DATA_CHANNEL_LABEL = "loup-garou-host";

function encodeBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = `${normalized}${"=".repeat((4 - (normalized.length % 4)) % 4)}`;
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeSignalPayload(payload) {
  return `${SIGNAL_PREFIX}${encodeBase64(JSON.stringify(payload))}`;
}

function decodeSignalPayload(code) {
  const trimmed = String(code || "").replace(/\s+/g, "").trim();
  if (!trimmed.startsWith(SIGNAL_PREFIX)) {
    throw new Error("Le code saisi n'est pas valide.");
  }

  const raw = decodeBase64(trimmed.slice(SIGNAL_PREFIX.length));
  const payload = JSON.parse(raw);
  return {
    version: payload.version ?? payload.v ?? 1,
    kind: payload.kind ?? payload.k,
    description: payload.description ?? payload.d ?? null,
  };
}

function waitForIceGatheringComplete(peer) {
  if (peer.iceGatheringState === "complete") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    function handleStateChange() {
      if (peer.iceGatheringState === "complete") {
        peer.removeEventListener("icegatheringstatechange", handleStateChange);
        resolve();
      }
    }

    peer.addEventListener("icegatheringstatechange", handleStateChange);
  });
}

function createPeerConnection() {
  return new RTCPeerConnection({
    iceServers: [],
  });
}

function safeSend(channel, payload) {
  if (!channel || channel.readyState !== "open") {
    return false;
  }

  channel.send(JSON.stringify(payload));
  return true;
}

function attachChannel(channel, callbacks) {
  channel.addEventListener("message", (event) => {
    try {
      const payload = JSON.parse(event.data);
      callbacks.onMessage(payload);
    } catch (error) {
      callbacks.onError(new Error("Message reseau invalide."));
    }
  });

  channel.addEventListener("open", callbacks.onOpen);
  channel.addEventListener("close", callbacks.onClose);
  channel.addEventListener("error", () => {
    callbacks.onError(new Error("Le canal reseau a rencontre une erreur."));
  });
}

async function createHostInvite(callbacks) {
  const peer = createPeerConnection();
  const channel = peer.createDataChannel(DATA_CHANNEL_LABEL, {
    ordered: true,
  });

  attachChannel(channel, callbacks);

  peer.addEventListener("connectionstatechange", () => {
    if (peer.connectionState === "failed" || peer.connectionState === "closed" || peer.connectionState === "disconnected") {
      callbacks.onClose();
    }
  });

  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer);
  await waitForIceGatheringComplete(peer);

  return {
    offerCode: encodeSignalPayload({
      v: 1,
      k: "offer",
      d: peer.localDescription,
    }),
    async applyAnswer(answerCode) {
      const payload = decodeSignalPayload(answerCode);
      if (payload.kind !== "answer" || !payload.description) {
        throw new Error("Le code de confirmation n'est pas valide.");
      }
      await peer.setRemoteDescription(payload.description);
    },
    send(payload) {
      return safeSend(channel, payload);
    },
    close() {
      try {
        channel.close();
      } catch (error) {
        // Ignore close races.
      }
      peer.close();
    },
    isOpen() {
      return channel.readyState === "open";
    },
  };
}

async function createClientConnection(callbacks, offerCode) {
  const payload = decodeSignalPayload(offerCode);
  if (payload.kind !== "offer" || !payload.description) {
    throw new Error("Le code de la partie n'est pas valide.");
  }

  const peer = createPeerConnection();
  let channel = null;

  peer.addEventListener("datachannel", (event) => {
    channel = event.channel;
    attachChannel(channel, callbacks);
  });

  peer.addEventListener("connectionstatechange", () => {
    if (peer.connectionState === "failed" || peer.connectionState === "closed" || peer.connectionState === "disconnected") {
      callbacks.onClose();
    }
  });

  await peer.setRemoteDescription(payload.description);
  const answer = await peer.createAnswer();
  await peer.setLocalDescription(answer);
  await waitForIceGatheringComplete(peer);

  return {
    answerCode: encodeSignalPayload({
      v: 1,
      k: "answer",
      d: peer.localDescription,
    }),
    send(payloadToSend) {
      return safeSend(channel, payloadToSend);
    },
    close() {
      try {
        if (channel) {
          channel.close();
        }
      } catch (error) {
        // Ignore close races.
      }
      peer.close();
    },
    isOpen() {
      return Boolean(channel && channel.readyState === "open");
    },
  };
}

window.LoupGarouRtc = { createHostInvite, createClientConnection };
})();
