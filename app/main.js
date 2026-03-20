(function () {
const {
  ROLE_DEFINITIONS,
  ROLE_ORDER,
  buildPublicSnapshot,
  createEmptyRoleConfig,
  createGameFromSetup,
  createId,
  getSuggestedComposition,
  getCurrentHunter,
  getCurrentJudge,
  getCurrentNightPlayer,
  getCurrentRevealPlayer,
  getCurrentVotePlayer,
  sanitizePlayerName,
  validateSetup
} = window.LoupGarouData;

const {
  acknowledgeHunterResult,
  acknowledgeJudgeResult,
  acknowledgeNightResult,
  acknowledgeReveal,
  acknowledgeVoteResult,
  beginNight,
  buildPlayerView,
  continueAfterNightSummary,
  continueAfterVoteSummary,
  openCurrentNightTurn,
  openCurrentReveal,
  openCurrentVoteTurn,
  openHunterTurn,
  openJudgeTurn,
  skipHunterAction,
  skipNightAction,
  startVote,
  submitCampMessage,
  submitHunter,
  submitJudge,
  submitNightAction,
  submitVote
} = window.LoupGarouFlow;

const { createClientConnection, createHostInvite } = window.LoupGarouRtc;

const app = document.getElementById("app");
const APP_NAME = "Loup-Garou de Lykan";

const state = {
  screen: "home",
  host: null,
  client: null,
};

app.addEventListener("click", handleClick);
app.addEventListener("submit", handleSubmit);
app.addEventListener("input", handleInput);
app.addEventListener("change", handleChange);

render();

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeJoinCode(value) {
  return String(value || "").replace(/\s+/g, "").trim();
}

function formatJoinCode(value) {
  const raw = normalizeJoinCode(value);
  const chunks = raw.match(/.{1,28}/g) || [];
  return chunks.map((chunk) => chunk.match(/.{1,4}/g)?.join(" ") || chunk).join("\n");
}

function getInviteStatusLabel(status) {
  if (status === "open") return "Pret";
  if (status === "answer-applied") return "Connexion en cours";
  if (status === "closed") return "Ferme";
  return "A confirmer";
}

function getSeatLabel(participant) {
  return participant.control === "local" ? "Sur ce telephone" : "Sur son appareil";
}

async function copyPlainText(value) {
  const text = String(value || "");
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const ghostField = document.createElement("textarea");
  ghostField.value = text;
  ghostField.setAttribute("readonly", "true");
  ghostField.style.position = "fixed";
  ghostField.style.opacity = "0";
  document.body.appendChild(ghostField);
  ghostField.select();
  document.execCommand("copy");
  document.body.removeChild(ghostField);
}

async function shareCode(text, label) {
  const payload = normalizeJoinCode(text);
  if (navigator.share) {
    try {
      await navigator.share({
        title: `${APP_NAME} - ${label}`,
        text: payload,
      });
      return true;
    } catch (error) {
      if (error && error.name === "AbortError") return false;
    }
  }
  await copyPlainText(payload);
  return true;
}

function createHostState(mode) {
  return {
    mode,
    participants: [],
    roleConfig: createEmptyRoleConfig(),
    localDraft: "",
    invites: [],
    peers: new Map(),
    game: null,
    error: "",
  };
}

function createClientState(mode) {
  return {
    mode,
    nameDraft: "",
    offerDraft: "",
    answerCode: "",
    status: "idle",
    transport: null,
    view: null,
    error: "",
  };
}

function setHome() {
  closeHostSession();
  closeClientSession();
  state.screen = "home";
  state.host = null;
  state.client = null;
  render();
}

function closeHostSession() {
  if (!state.host) return;
  state.host.invites.forEach((invite) => {
    if (invite.transport) invite.transport.close();
  });
  state.host.peers.forEach((peer) => {
    if (peer.transport) peer.transport.close();
  });
}

function closeClientSession() {
  if (!state.client?.transport) return;
  state.client.transport.close();
}

function findParticipantById(host, participantId) {
  return host.participants.find((participant) => participant.id === participantId) || null;
}

function findParticipantByConnectionId(host, connectionId) {
  return host.participants.find((participant) => participant.connectionId === connectionId) || null;
}

function getSceneParticipant(host) {
  if (!host?.game) return null;
  const scene = host.game.scene;
  const currentPlayer =
    scene === "reveal-pass" || scene === "reveal-secret"
      ? getCurrentRevealPlayer(host.game)
      : scene === "night-pass" || scene === "night-secret" || scene === "night-result"
        ? getCurrentNightPlayer(host.game)
        : scene === "vote-pass" || scene === "vote-secret" || scene === "vote-result"
          ? getCurrentVotePlayer(host.game)
          : scene === "judge-pass" || scene === "judge-secret" || scene === "judge-result"
            ? getCurrentJudge(host.game)
            : scene === "hunter-pass" || scene === "hunter-secret" || scene === "hunter-result"
              ? getCurrentHunter(host.game)
              : null;

  return currentPlayer ? findParticipantById(host, currentPlayer.id) : null;
}

function validateHostedSetup(host) {
  const players = host.participants.map((participant) => ({
    id: participant.id,
    name: participant.name,
  }));
  const validation = validateSetup(players, host.roleConfig);
  const errors = [...validation.errors];
  const localCount = host.participants.filter((participant) => participant.control === "local").length;
  const disconnectedRemote = host.participants.filter((participant) => participant.control === "remote" && !participant.connected);

  if (host.mode === "multiplayer" && localCount !== 1) {
    errors.unshift("Pour une partie chacun sur son appareil, ajoute seulement la personne qui organise sur ce telephone.");
  }

  if (disconnectedRemote.length) {
    errors.unshift("Tous les joueurs doivent etre prets avant de lancer la partie.");
  }

  return {
    ...validation,
    valid: errors.length === 0,
    errors,
  };
}

function ensureUniqueName(host, preferredName) {
  const usedNames = new Set(host.participants.map((participant) => participant.name.toLowerCase()));
  let candidate = preferredName || "Joueur";
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${preferredName} ${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function buildLobbyView(host, participant) {
  return {
    kind: "lobby",
    title: "La partie se prepare",
    text: "Patiente un instant. L'organisateur finalise les joueurs et les roles.",
    participantName: participant.name,
    participants: host.participants.map((entry) => ({
      name: entry.name,
      controlLabel: getSeatLabel(entry),
      connected: entry.connected,
    })),
    mode: host.mode,
  };
}

function buildRemotePayload(host, participant) {
  return host.game ? buildPlayerView(host.game, participant.id) : buildLobbyView(host, participant);
}

function pushViewsToClients(host) {
  host.participants
    .filter((participant) => participant.control === "remote" && participant.connected && participant.connectionId)
    .forEach((participant) => {
      const peer = host.peers.get(participant.connectionId);
      if (!peer || !peer.transport || !peer.transport.isOpen()) return;
      peer.transport.send({
        type: "client-view",
        view: buildRemotePayload(host, participant),
      });
    });
}

function autoAdvanceRemoteTurn(host) {
  if (!host?.game) return false;
  const participant = getSceneParticipant(host);
  if (!participant || participant.control !== "remote" || !participant.connected) return false;

  const scene = host.game.scene;
  if (scene === "reveal-pass") return openCurrentReveal(host.game).ok;
  if (scene === "night-pass") return openCurrentNightTurn(host.game).ok;
  if (scene === "vote-pass") return openCurrentVoteTurn(host.game).ok;
  if (scene === "judge-pass") return openJudgeTurn(host.game).ok;
  if (scene === "hunter-pass") return openHunterTurn(host.game).ok;
  return false;
}

function syncHostState() {
  if (!state.host) return;
  while (autoAdvanceRemoteTurn(state.host)) {
    // Some remote turns can be opened immediately after another.
  }
  pushViewsToClients(state.host);
  render();
}

function hostActionResult(result, fallbackError) {
  if (!result?.ok) {
    state.host.error = result?.error || fallbackError;
    render();
    return false;
  }
  state.host.error = "";
  syncHostState();
  return true;
}

function clientSend(message) {
  if (!state.client?.transport?.isOpen()) {
    state.client.error = "La partie n'est pas encore prete sur cet appareil.";
    render();
    return;
  }
  state.client.transport.send(message);
}

async function createHostInviteCard() {
  const host = state.host;
  const connectionId = createId("conn");
  const inviteId = createId("invite");

  const transport = await createHostInvite({
    onOpen() {
      const invite = host.invites.find((entry) => entry.id === inviteId);
      if (invite) invite.status = "open";
      const peer = host.peers.get(connectionId);
      if (peer) peer.connected = true;
      syncHostState();
    },
    onClose() {
      const participant = findParticipantByConnectionId(host, connectionId);
      if (participant) {
        participant.connected = false;
      }
      const invite = host.invites.find((entry) => entry.id === inviteId);
      if (invite && invite.status !== "joined") {
        invite.status = "closed";
      }
      syncHostState();
    },
    onError(error) {
      host.error = error.message;
      render();
    },
    onMessage(message) {
      handleHostPeerMessage(connectionId, message);
    },
  });

  host.peers.set(connectionId, {
    transport,
    participantId: null,
    connected: false,
  });

  host.invites.unshift({
    id: inviteId,
    connectionId,
    offerCode: transport.offerCode,
    answerDraft: "",
    status: "awaiting-answer",
    transport,
  });
}

function handleHostPeerMessage(connectionId, message) {
  const host = state.host;
  const peer = host.peers.get(connectionId);
  if (!peer) return;

  if (message.type === "hello") {
    if (peer.participantId) return;
    if (host.game) {
      peer.transport.send({ type: "error", message: "La partie a deja commence." });
      return;
    }

    const rawName = sanitizePlayerName(message.playerName);
    const playerName = ensureUniqueName(host, rawName || "Joueur");
    const participant = {
      id: createId("player"),
      name: playerName,
      control: "remote",
      connectionId,
      connected: true,
    };
    host.participants.push(participant);
    peer.participantId = participant.id;
    host.invites = host.invites.filter((invite) => invite.connectionId !== connectionId);
    syncHostState();
    return;
  }

  const participant = peer.participantId ? findParticipantById(host, peer.participantId) : null;
  if (!participant || !host.game) return;

  let result = null;
  if (message.type === "camp-message") result = submitCampMessage(host.game, participant.id, message.content);
  if (message.type === "ack-reveal") result = acknowledgeReveal(host.game, participant.id);
  if (message.type === "night-skip") result = skipNightAction(host.game, participant.id);
  if (message.type === "night-action") result = submitNightAction(host.game, participant.id, message.payload);
  if (message.type === "ack-night-result") result = acknowledgeNightResult(host.game, participant.id);
  if (message.type === "vote-action") result = submitVote(host.game, participant.id, message.targetId);
  if (message.type === "ack-vote-result") result = acknowledgeVoteResult(host.game, participant.id);
  if (message.type === "judge-action") result = submitJudge(host.game, participant.id, message.decision);
  if (message.type === "ack-judge-result") result = acknowledgeJudgeResult(host.game, participant.id);
  if (message.type === "hunter-action") result = submitHunter(host.game, participant.id, message.targetId);
  if (message.type === "hunter-skip") result = skipHunterAction(host.game, participant.id);
  if (message.type === "ack-hunter-result") result = acknowledgeHunterResult(host.game, participant.id);

  if (!result) return;

  if (!result.ok) {
    peer.transport.send({ type: "error", message: result.error });
    return;
  }

  host.error = "";
  syncHostState();
}

function handleClientPeerMessage(message) {
  if (!state.client) return;
  if (message.type === "client-view") {
    state.client.view = message.view;
    state.client.status = "connected";
    state.client.error = "";
    render();
    return;
  }
  if (message.type === "error") {
    state.client.error = message.message;
    render();
  }
}

function startHost(mode) {
  state.host = createHostState(mode);
  state.client = null;
  state.screen = "host";
  render();
}

function startJoin(mode) {
  state.client = createClientState(mode);
  state.host = null;
  state.screen = "client";
  render();
}

function render() {
  app.innerHTML = `
    <section class="shell">
      ${state.screen === "home" ? renderHome() : state.screen === "host" ? renderHost() : renderClient()}
    </section>
  `;
}

function renderHome() {
  return `
    <article class="card hero-card stack">
      <div class="stack">
        <div>
          <p class="eyebrow">Jeu mobile</p>
          <h1 class="title">${APP_NAME}</h1>
        </div>
        <p class="subtitle">
          Cree une partie, rejoins tes amis ou joue sur un seul telephone. Tout se fait directement dans l'application.
        </p>
      </div>

      <div class="pill-row">
        <span class="pill highlight">Pense pour mobile</span>
        <span class="pill">Roles secrets</span>
        <span class="pill">Sans installation complexe</span>
      </div>

      <div class="home-actions">
        <button class="btn btn-primary btn-large" data-action="open-host" data-mode="multiplayer">Creer une partie</button>
        <button class="btn btn-secondary btn-large" data-action="open-client" data-mode="multiplayer">Rejoindre une partie</button>
        <a class="btn-link btn-ghost btn-large" href="./local.html">Jouer sur un seul appareil</a>
      </div>

      <section class="mode-grid">
        <article class="mode-card">
          <div class="stack">
            <div>
              <p class="eyebrow">Chacun sur son appareil</p>
              <h2>Entre amis</h2>
            </div>
            <p class="muted">Une personne organise la partie, les autres rejoignent avec leur pseudo et un code.</p>
          </div>
        </article>

        <article class="mode-card">
          <div class="stack">
            <div>
              <p class="eyebrow">Telephone partage</p>
              <h2>Un seul appareil</h2>
            </div>
            <p class="muted">Les joueurs se passent le telephone, comme dans la version solo deja en place.</p>
          </div>
        </article>
      </section>

      <div class="info-box">
        Astuce: les parties entre appareils sont plus fiables quand tout le monde est sur le meme reseau ou le meme partage de connexion.
      </div>
    </article>
  `;
}

function renderPublicState(publicState) {
  return `
    <section class="panel stack">
      <div class="section-title">
        <h3>Vue de la partie</h3>
        <div class="stats-row">
          <span class="stat-pill highlight">Nuit ${publicState.nightNumber || 0}</span>
          <span class="stat-pill">${publicState.livingPlayers.length} vivants</span>
          <span class="stat-pill">${publicState.deadPlayers.length} morts</span>
        </div>
      </div>

      <div class="roster-grid">
        <div class="stack">
          <strong>Joueurs encore en vie</strong>
          <div class="name-grid">
            ${publicState.livingPlayers.length ? publicState.livingPlayers.map((name) => `<span class="name-chip">${escapeHtml(name)}</span>`).join("") : `<span class="muted">Aucun.</span>`}
          </div>
        </div>
        <div class="stack">
          <strong>Joueurs elimines</strong>
          <div class="name-grid">
            ${publicState.deadPlayers.length ? publicState.deadPlayers.map((name) => `<span class="name-chip dead">${escapeHtml(name)}</span>`).join("") : `<span class="muted">Personne pour l'instant.</span>`}
          </div>
        </div>
      </div>

      ${
        publicState.history.length
          ? `<div class="history-list">
              ${publicState.history.map((item) => `<article class="history-card"><h3>${escapeHtml(item.title)}</h3><p class="muted">${escapeHtml(item.text)}</p></article>`).join("")}
            </div>`
          : ""
      }
    </section>
  `;
}

function renderRoleConfigItem(host, roleId) {
  const role = ROLE_DEFINITIONS[roleId];
  const count = host.roleConfig[roleId];
  const checked = count > 0;
  return `
    <article class="role-card">
      <div class="stack">
        <div class="section-title">
          <h3>${escapeHtml(role.name)}</h3>
          <span class="pill">${role.unique ? "Unique" : "Plusieurs"}</span>
        </div>
        <p class="muted">${escapeHtml(role.setupDescription)}</p>
      </div>
      <div class="role-controls">
        <label class="check-wrap">
          <input class="checkbox" type="checkbox" data-role-toggle="${roleId}" ${checked ? "checked" : ""}>
          <span>Activer</span>
        </label>
        ${
          role.unique
            ? `<span class="pill">${checked ? "1" : "0"}</span>`
            : `<label class="quantity-box">
                <span>Quantite</span>
                <input class="number-input" type="number" min="1" max="${Math.max(host.participants.length, 1)}" data-role-count="${roleId}" value="${checked ? count : role.defaultCount}" ${checked ? "" : "disabled"}>
              </label>`
        }
      </div>
    </article>
  `;
}

function renderTargetOptions(targets, fieldName, { allowBlank = false, checkbox = false } = {}) {
  const type = checkbox ? "checkbox" : "radio";
  const blankOption = allowBlank && !checkbox
    ? `<label class="target-option"><input type="radio" name="${fieldName}" value="" checked><span><strong>Ne rien choisir</strong><em>Conserver cette action</em></span></label>`
    : "";
  const items = targets.map((target, index) => {
    const checked = !checkbox && !allowBlank && index === 0 ? "checked" : "";
    return `
      <label class="target-option">
        <input type="${type}" name="${fieldName}" value="${target.id}" ${checked}>
        <span>
          <strong>${escapeHtml(target.name)}</strong>
          <em>${escapeHtml(target.detail)}</em>
        </span>
      </label>
    `;
  }).join("");
  return `${blankOption}${items}`;
}

function renderCampThread(thread, prefix) {
  if (!thread) return "";
  return `
    <section class="camp-thread ${thread.camp}">
      <div class="section-title">
        <h3>${escapeHtml(thread.title)}</h3>
        <span class="pill">${thread.messages.length} message${thread.messages.length > 1 ? "s" : ""}</span>
      </div>
      <p class="muted">${escapeHtml(thread.description)}</p>
      <div class="camp-thread-feed">
        ${
          thread.messages.length
            ? thread.messages.map((message) => `<article class="camp-thread-message"><div class="camp-thread-author">${message.authorName ? escapeHtml(message.authorName) : "Fil prive"}</div><p class="camp-thread-text">${escapeHtml(message.content)}</p></article>`).join("")
            : `<div class="camp-thread-empty">${escapeHtml(thread.emptyText)}</div>`
        }
      </div>
      ${thread.sentLabel ? `<div class="success-box">${escapeHtml(thread.sentLabel)}</div>` : ""}
      <form class="stack" data-form="${prefix}-camp-message">
        <textarea class="message-input" name="messageContent" maxlength="${thread.maxLength}" rows="4" placeholder="${escapeHtml(thread.placeholder)}" ${thread.canSend ? "" : "disabled"}></textarea>
        <button class="btn btn-secondary" type="submit" ${thread.canSend ? "" : "disabled"}>${escapeHtml(thread.submitLabel)}</button>
      </form>
    </section>
  `;
}

function renderDeviceView(view, prefix) {
  if (!view) return "";
  const baseNotices = `
    ${view.loverName ? `<div class="info-box"><strong>Lien secret :</strong> ${escapeHtml(view.loverName)}</div>` : ""}
    ${view.roleHunterTargetName ? `<div class="info-box"><strong>Ta cible secrete :</strong> ${escapeHtml(view.roleHunterTargetName)}</div>` : ""}
  `;

  if (view.kind === "waiting" || view.kind === "public-summary" || view.kind === "public-discussion" || view.kind === "public-intro" || view.kind === "lobby") {
    return `
      <article class="card stack">
        <div>
          <p class="eyebrow">${view.kind === "lobby" ? "Salle" : "Partie"}</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        ${view.kind === "lobby" ? `<div class="player-list">${view.participants.map((participant) => `<article class="player-card"><div class="player-head"><strong>${escapeHtml(participant.name)}</strong><div class="badge-row"><span class="badge highlight">${escapeHtml(participant.controlLabel)}</span>${participant.connected ? "" : `<span class="badge danger">Hors ligne</span>`}</div></div></article>`).join("")}</div>` : ""}
        ${view.publicState ? renderPublicState(view.publicState) : ""}
      </article>
    `;
  }

  if (view.kind === "role-reveal") {
    return `
      <article class="card stack secret-card">
        <div>
          <p class="eyebrow">Role secret</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        <section class="role-reveal">
          <p class="eyebrow">Ton camp</p>
          <h2 class="role-name">${escapeHtml(view.roleName)}</h2>
          <p class="role-goal">${escapeHtml(view.roleDescription)}</p>
          <p class="role-goal"><strong>Objectif :</strong> ${escapeHtml(view.roleObjective)}</p>
        </section>
        ${baseNotices}
        <div class="button-row">
          <button class="btn btn-primary" data-action="${prefix}-ack-reveal">C'est bon</button>
        </div>
      </article>
    `;
  }

  if (view.kind === "night-result" || view.kind === "vote-result" || view.kind === "judge-result" || view.kind === "hunter-result") {
    const actionName = view.kind === "night-result" ? `${prefix}-ack-night-result` : view.kind === "vote-result" ? `${prefix}-ack-vote-result` : view.kind === "judge-result" ? `${prefix}-ack-judge-result` : `${prefix}-ack-hunter-result`;
    return `
      <article class="card stack secret-card">
        <div>
          <p class="eyebrow">Information secrete</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        <div class="button-row">
          <button class="btn btn-primary" data-action="${actionName}">Continuer</button>
        </div>
      </article>
    `;
  }

  if (view.kind === "vote-action") {
    return `
      <article class="card stack secret-card">
        <div>
          <p class="eyebrow">Vote secret</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        ${baseNotices}
        <form class="stack" data-form="${prefix}-vote-action">
          <div class="target-list">${renderTargetOptions(view.targets, "targetId")}</div>
          <button class="btn btn-primary" type="submit">Confirmer</button>
        </form>
      </article>
    `;
  }

  if (view.kind === "judge-action") {
    return `
      <article class="card stack secret-card">
        <div>
          <p class="eyebrow">Pouvoir du Juge</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        ${baseNotices}
        <form class="stack" data-form="${prefix}-judge-action">
          <label class="target-option"><input type="radio" name="decision" value="keep" checked><span><strong>Laisser faire</strong><em>Le vote s'applique normalement</em></span></label>
          <label class="target-option"><input type="radio" name="decision" value="cancel"><span><strong>Annuler</strong><em>Ton pouvoir sera utilise</em></span></label>
          <button class="btn btn-primary" type="submit">Confirmer</button>
        </form>
      </article>
    `;
  }

  if (view.kind === "hunter-action") {
    return `
      <article class="card stack secret-card">
        <div>
          <p class="eyebrow">Dernier tir</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        ${view.targets.length ? `<form class="stack" data-form="${prefix}-hunter-action"><div class="target-list">${renderTargetOptions(view.targets, "targetId")}</div><button class="btn btn-primary" type="submit">Confirmer</button></form>` : `<div class="info-box">Aucune cible valide n'est encore vivante.</div><div class="button-row"><button class="btn btn-secondary" data-action="${prefix}-hunter-skip">Continuer</button></div>`}
      </article>
    `;
  }

  if (view.kind === "game-over") {
    return `
      <article class="card stack">
        <div>
          <p class="eyebrow">Fin de partie</p>
          <h1 class="screen-title">${escapeHtml(view.title)}</h1>
        </div>
        <p class="screen-text">${escapeHtml(view.text)}</p>
        <section class="final-grid">
          ${view.finalPlayers.map((player) => `<article class="final-player"><div class="final-top"><strong>${escapeHtml(player.name)}</strong><div class="badge-row"><span class="badge ${player.alive ? "highlight" : "danger"}">${player.alive ? "Vivant" : "Mort"}</span></div></div><div>${escapeHtml(player.roleName)}</div><div class="muted">${player.enchanted ? "Enchante" : "Non enchante"}</div>${player.loverName ? `<div class="muted">Amoureux avec ${escapeHtml(player.loverName)}</div>` : ""}${player.roleHunterTargetName ? `<div class="muted">Cible secrete : ${escapeHtml(player.roleHunterTargetName)}</div>` : ""}</article>`).join("")}
        </section>
      </article>
    `;
  }

  const action = view.action;
  return `
    <article class="card stack secret-card">
      <div>
        <p class="eyebrow">Nuit · ${escapeHtml(view.roleName)}</p>
        <h1 class="screen-title">C'est a toi de jouer</h1>
      </div>
      <p class="screen-text">${escapeHtml(view.text)}</p>
      ${baseNotices}
      ${renderCampThread(action.campThread, prefix)}
      <div class="${action.noticeKind === "error" ? "error-box" : "info-box"}">${escapeHtml(action.noticeText)}</div>
      ${
        action.type === "none"
          ? `<div class="button-row"><button class="btn btn-primary" data-action="${prefix}-night-skip">Terminer mon passage</button></div>`
          : action.type === "spy"
            ? `<form class="stack" data-form="${prefix}-night-action"><input type="hidden" name="actionType" value="spy"><button class="btn btn-primary" type="submit">Intercepter un message</button></form>`
            : `<form class="stack" data-form="${prefix}-night-action">
                <input type="hidden" name="actionType" value="${action.type}">
                ${
                  action.type === "cupid"
                    ? `<div class="target-list">${renderTargetOptions(action.targets, "loverIds", { checkbox: true })}</div>`
                    : action.type === "sabotage" || action.type === "seer"
                      ? `<div class="target-list">${renderTargetOptions(action.targets, "targetId")}</div>`
                      : action.type === "wolf-vote"
                        ? `<div class="target-list">${renderTargetOptions(action.targets, "targetId")}</div>${action.canExtraKill ? `<div class="stack"><strong>Action supplementaire</strong><div class="target-list">${renderTargetOptions(action.targets, "extraTargetId", { allowBlank: true })}</div></div>` : ""}`
                        : action.type === "flute"
                          ? `<input type="hidden" name="requiredCount" value="${action.requiredCount}"><div class="target-list">${renderTargetOptions(action.targets, "targets", { checkbox: true })}</div>`
                          : action.type === "witch"
                            ? `${action.canSave ? `<label class="target-option"><input type="checkbox" name="save"><span><strong>${escapeHtml(action.saveLabel)}</strong><em>Potion de vie</em></span></label>` : `<div class="muted">${action.saveSpent ? "Potion de vie deja utilisee." : "Pas de potion de vie disponible."}</div>`}${action.canKill ? `<div class="stack"><strong>Potion de mort</strong><div class="target-list">${renderTargetOptions(action.killTargets, "killTargetId", { allowBlank: true })}</div></div>` : `<div class="muted">${action.killSpent ? "Potion de mort deja utilisee." : "Aucune cible valide pour la potion de mort."}</div>`}`
                            : ""
                }
                <button class="btn btn-primary" type="submit">Confirmer</button>
              </form>`
      }
    </article>
  `;
}

function buildNightOrderPreview(roleConfig, isFirstNight = true) {
  const hasRole = (roleId) => Number(roleConfig[roleId] || 0) > 0;
  const order = [];

  if (hasRole("saboteur")) order.push("Saboteur");
  if (isFirstNight && hasRole("cupid")) order.push("Cupidon");
  if (hasRole("flute")) order.push("Joueur de Flute");
  if (hasRole("seer")) order.push("Voyante");
  if (hasRole("werewolf")) order.push("Loups-Garous");
  if (hasRole("bigbadwolf")) order.push("Grand Mechant Loup");
  if (hasRole("spy")) order.push("Petite Fille");
  if (hasRole("witch")) order.push("Sorciere");

  return order;
}

function renderHost() {
  const host = state.host;
  if (!host.game) {
    const validation = validateHostedSetup(host);
    const firstNightPreview = buildNightOrderPreview(host.roleConfig, true);
    const nextNightPreview = buildNightOrderPreview(host.roleConfig, false);
    return `
      <article class="card stack">
        <div class="top-bar">
          <div>
            <p class="eyebrow">${APP_NAME}</p>
            <h1 class="screen-title">Creer une partie</h1>
          </div>
          <button class="btn btn-ghost" data-action="back-home">Retour</button>
        </div>

        <div class="button-row">
          <button class="btn ${host.mode === "multiplayer" ? "btn-primary" : "btn-secondary"}" data-action="switch-host-mode" data-mode="multiplayer">Chacun sur son appareil</button>
          <button class="btn ${host.mode === "hybrid" ? "btn-primary" : "btn-secondary"}" data-action="switch-host-mode" data-mode="hybrid">Des joueurs partagent ce telephone</button>
        </div>

        <p class="screen-text">
          ${host.mode === "hybrid" ? "Ajoute ici les joueurs qui utiliseront ce telephone, puis invite les autres avec un code." : "Ajoute la personne qui organise sur ce telephone, puis cree un code pour chaque autre joueur."}
        </p>

        ${host.error ? `<div class="error-box">${escapeHtml(host.error)}</div>` : ""}

        <section class="panel-grid">
          <div class="stack">
            <section class="panel stack">
              <div class="section-title">
                <h2>1. Joueurs</h2>
                <span class="pill">${host.participants.length} joueur${host.participants.length > 1 ? "s" : ""}</span>
              </div>
              <form class="stack" data-form="host-add-local-player">
                <label class="field-group">
                  <span class="field-label">${host.mode === "multiplayer" ? "Ton pseudo sur ce telephone" : "Pseudo a ajouter sur ce telephone"}</span>
                  <input class="text-input" type="text" name="playerName" maxlength="20" autocomplete="off" placeholder="Ex. Camille" value="${escapeHtml(host.localDraft)}" ${host.mode === "multiplayer" && host.participants.some((participant) => participant.control === "local") ? "disabled" : ""}>
                </label>
                <button class="btn btn-secondary" type="submit" ${host.mode === "multiplayer" && host.participants.some((participant) => participant.control === "local") ? "disabled" : ""}>Ajouter</button>
              </form>
              <div class="player-list">
                ${host.participants.length ? host.participants.map((participant) => `<article class="player-card"><div class="player-head"><strong>${escapeHtml(participant.name)}</strong><div class="badge-row"><span class="badge ${participant.control === "remote" ? "warn" : "highlight"}">${escapeHtml(getSeatLabel(participant))}</span>${participant.connected ? "" : `<span class="badge danger">Hors ligne</span>`}</div></div><div class="button-row"><button class="btn btn-danger" data-action="remove-participant" data-participant-id="${participant.id}">Retirer</button></div></article>`).join("") : `<div class="info-box">Ajoute d'abord les joueurs de la partie.</div>`}
              </div>
            </section>

            <section class="panel stack">
              <div class="section-title">
                <h2>2. Inviter un joueur</h2>
                <button class="btn btn-secondary" data-action="create-invite">Creer un code</button>
              </div>
              <div class="info-box">Partage un code de partie a chaque joueur qui rejoint. Quand il te renvoie son code de confirmation, colle-le ici.</div>
              ${host.invites.length ? host.invites.map((invite, index) => `<article class="connection-card"><div class="section-title"><h3>Invitation ${index + 1}</h3><span class="badge ${invite.status === "open" ? "highlight" : invite.status === "closed" ? "danger" : "warn"}">${getInviteStatusLabel(invite.status)}</span></div><label class="field-group"><span class="field-label">Code de la partie</span><textarea id="offer-${invite.id}" class="code-input" readonly>${escapeHtml(formatJoinCode(invite.offerCode))}</textarea></label><div class="code-toolbar"><button class="btn btn-secondary" data-action="copy-text" data-copy-target="offer-${invite.id}">Copier</button><button class="btn btn-secondary" data-action="share-text" data-copy-target="offer-${invite.id}" data-share-label="Code de la partie">Partager</button></div><form class="stack" data-form="host-apply-answer" data-invite-id="${invite.id}"><label class="field-group"><span class="field-label">Code de confirmation</span><textarea class="code-input" name="answerCode" rows="5" placeholder="Colle ici le code de confirmation">${escapeHtml(invite.answerDraft || "")}</textarea></label><button class="btn btn-primary" type="submit">Valider</button></form></article>`).join("") : `<div class="info-box">Aucun code en attente. Cree un code pour inviter un nouveau joueur.</div>`}
            </section>
          </div>

          <section class="panel stack">
            <div class="section-title">
              <h2>3. Roles</h2>
              <span class="pill">${validation.totalRoles}/${validation.playerCount || 0}</span>
            </div>
            <div class="button-row">
              <button class="btn btn-secondary" data-action="suggest-composition">Remplir automatiquement</button>
              <button class="btn btn-primary" data-action="start-hosted-game" ${validation.valid ? "" : "disabled"}>Commencer la partie</button>
            </div>
            ${validation.valid ? `<div class="success-box">Composition valide : ${validation.totalRoles} roles pour ${validation.playerCount} joueurs.</div>` : `<div class="error-box"><ul class="clean-list">${validation.errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul></div>`}
            <div class="split-grid">
              <div class="info-box"><strong>Premiere nuit :</strong><br>${firstNightPreview.length ? escapeHtml(firstNightPreview.join(" > ")) : "Aucun role de nuit actif."}</div>
              <div class="info-box"><strong>Nuits suivantes :</strong><br>${nextNightPreview.length ? escapeHtml(nextNightPreview.join(" > ")) : "Aucun role de nuit actif."}</div>
            </div>
            <div class="role-list">${ROLE_ORDER.map((roleId) => renderRoleConfigItem(host, roleId)).join("")}</div>
          </section>
        </section>
      </article>
    `;
  }

  const participant = getSceneParticipant(host);
  const publicState = buildPublicSnapshot(host.game);
  const view = participant && participant.control === "local" && ["reveal-secret", "night-secret", "night-result", "vote-secret", "vote-result", "judge-secret", "judge-result", "hunter-secret", "hunter-result", "game-over"].includes(host.game.scene)
    ? buildPlayerView(host.game, participant.id)
    : null;

  const body = host.game.scene === "night-intro"
    ? `<article class="card stack"><div><p class="eyebrow">Partie</p><h1 class="screen-title">${host.game.nightNumber === 0 ? "La partie va commencer" : "La nuit tombe"}</h1></div><p class="screen-text">${host.game.nightNumber === 0 ? "Tout le monde est pret. Lance la premiere nuit quand le groupe est installe." : "Les passages secrets vont s'enchainer dans l'ordre des roles encore en jeu."}</p><div class="button-row"><button class="btn btn-primary" data-action="host-start-night">Lancer la nuit</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
    : host.game.scene === "discussion"
      ? `<article class="card stack"><div><p class="eyebrow">Jour ${host.game.nightNumber}</p><h1 class="screen-title">Discussion</h1></div><p class="screen-text">Laissez le groupe debattre, puis ouvrez le vote secret quand tout le monde est pret.</p><div class="button-row"><button class="btn btn-primary" data-action="host-start-vote">Ouvrir le vote</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
      : host.game.scene === "night-summary"
        ? `<article class="card stack"><div><p class="eyebrow">Aube</p><h1 class="screen-title">${escapeHtml(host.game.summary.title)}</h1></div><p class="screen-text">${escapeHtml(host.game.summary.text)}</p><div class="button-row"><button class="btn btn-primary" data-action="host-continue-night-summary">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
        : host.game.scene === "vote-summary"
          ? `<article class="card stack"><div><p class="eyebrow">Jour ${host.game.nightNumber}</p><h1 class="screen-title">${escapeHtml(host.game.summary.title)}</h1></div><p class="screen-text">${escapeHtml(host.game.summary.text)}</p><div class="button-row"><button class="btn btn-primary" data-action="host-continue-vote-summary">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
          : host.game.scene === "game-over"
            ? `${renderDeviceView(buildPlayerView(host.game, host.participants[0]?.id || participant?.id), "host-local")}<div class="button-row"><button class="btn btn-ghost" data-action="back-home">Retour au menu</button></div>`
            : participant && participant.control === "local"
              ? host.game.scene === "reveal-pass"
                ? `<article class="card stack"><div><p class="eyebrow">Distribution</p><h1 class="screen-title">Passe le telephone a ${escapeHtml(participant.name)}</h1></div><p class="screen-text">Le joueur regarde son role en secret puis rend le telephone.</p><div class="button-row"><button class="btn btn-primary" data-action="host-open-local-reveal">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
                : host.game.scene === "night-pass"
                  ? `<article class="card stack"><div><p class="eyebrow">Nuit</p><h1 class="screen-title">C'est au tour de ${escapeHtml(participant.name)}</h1></div><p class="screen-text">Passe le telephone au bon joueur pour son action secrete.</p><div class="button-row"><button class="btn btn-primary" data-action="host-open-local-night">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
                  : host.game.scene === "vote-pass"
                    ? `<article class="card stack"><div><p class="eyebrow">Vote</p><h1 class="screen-title">C'est au tour de ${escapeHtml(participant.name)}</h1></div><p class="screen-text">Le joueur vote seul puis rend le telephone.</p><div class="button-row"><button class="btn btn-primary" data-action="host-open-local-vote">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
                    : host.game.scene === "judge-pass"
                      ? `<article class="card stack"><div><p class="eyebrow">Juge</p><h1 class="screen-title">C'est au tour de ${escapeHtml(participant.name)}</h1></div><p class="screen-text">Le Juge consulte l'ecran seul avant l'annonce publique.</p><div class="button-row"><button class="btn btn-primary" data-action="host-open-local-judge">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
                      : host.game.scene === "hunter-pass"
                        ? `<article class="card stack"><div><p class="eyebrow">Chasseur</p><h1 class="screen-title">C'est au tour de ${escapeHtml(participant.name)}</h1></div><p class="screen-text">Le Chasseur agit en secret avant de quitter la partie.</p><div class="button-row"><button class="btn btn-primary" data-action="host-open-local-hunter">Continuer</button><button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`
                        : renderDeviceView(view, "host-local")
              : `<article class="card stack"><div><p class="eyebrow">Tour en cours</p><h1 class="screen-title">${participant ? `${escapeHtml(participant.name)} joue sur son appareil` : "En attente"}</h1></div><p class="screen-text">${participant?.connected ? "Le joueur voit son ecran prive sur son appareil. Attends sa validation." : "La connexion de ce joueur est interrompue. Tu peux reprendre son tour sur ce telephone si besoin."}</p><div class="button-row">${participant ? `<button class="btn btn-secondary" data-action="take-over-player" data-participant-id="${participant.id}">Reprendre sur ce telephone</button>` : ""}<button class="btn btn-ghost" data-action="back-home">Quitter</button></div></article>`;

  return `
    <div class="stack">
      ${host.error ? `<div class="error-box">${escapeHtml(host.error)}</div>` : ""}
      ${body}
      ${renderPublicState(publicState)}
    </div>
  `;
}

function renderClient() {
  const client = state.client;
  if (client.status === "connected" && client.view) {
    return `
      <div class="stack">
        ${client.error ? `<div class="error-box">${escapeHtml(client.error)}</div>` : ""}
        ${renderDeviceView(client.view, "client")}
        <div class="button-row">
          <button class="btn btn-ghost" data-action="back-home">Quitter</button>
        </div>
      </div>
    `;
  }

  return `
    <article class="card stack">
      <div class="top-bar">
        <div>
          <p class="eyebrow">${APP_NAME}</p>
          <h1 class="screen-title">Rejoindre une partie</h1>
        </div>
        <button class="btn btn-ghost" data-action="back-home">Retour</button>
      </div>

      <p class="screen-text">Entre ton pseudo et le code partage par l'organisateur.</p>
      ${client.error ? `<div class="error-box">${escapeHtml(client.error)}</div>` : ""}
      <div class="info-box">
        Sur certains appareils, une courte confirmation peut etre demandee juste apres.
      </div>

      <form class="stack" data-form="client-join">
        <label class="field-group">
          <span class="field-label">Pseudo</span>
          <input class="text-input" type="text" name="playerName" maxlength="20" autocomplete="off" value="${escapeHtml(client.nameDraft)}" placeholder="Ex. Camille">
        </label>
        <label class="field-group">
          <span class="field-label">Code de la partie</span>
          <textarea class="code-input" name="offerCode" rows="6" placeholder="Colle ici le code de la partie">${escapeHtml(client.offerDraft)}</textarea>
        </label>
        <button class="btn btn-primary" type="submit">Rejoindre</button>
      </form>

      ${
        client.answerCode
          ? `<section class="panel stack">
              <div class="section-title">
                <h2>Code de confirmation</h2>
                <span class="badge ${client.status === "connected" ? "highlight" : "warn"}">${client.status === "connected" ? "Pret" : "En attente"}</span>
              </div>
              <p class="screen-text">Partage ce code a l'organisateur. Tu arriveras dans la partie des que la confirmation sera validee.</p>
              <textarea id="client-answer" class="code-input" readonly>${escapeHtml(formatJoinCode(client.answerCode))}</textarea>
              <div class="code-toolbar">
                <button class="btn btn-secondary" data-action="copy-text" data-copy-target="client-answer">Copier</button>
                <button class="btn btn-secondary" data-action="share-text" data-copy-target="client-answer" data-share-label="Code de confirmation">Partager</button>
              </div>
            </section>`
          : ""
      }
    </article>
  `;
}

function handleClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, mode, participantId, copyTarget, shareLabel } = button.dataset;

  if (action === "open-host") {
    startHost(mode);
    return;
  }

  if (action === "open-client") {
    startJoin(mode);
    return;
  }

  if (action === "back-home") {
    setHome();
    return;
  }

  if (action === "switch-host-mode" && state.host && !state.host.game) {
    state.host.mode = mode === "hybrid" ? "hybrid" : "multiplayer";
    state.host.error = "";
    render();
    return;
  }

  if (action === "copy-text") {
    const source = document.getElementById(copyTarget);
    if (source) {
      copyPlainText(normalizeJoinCode(source.value || source.textContent || "")).catch((error) => {
        if (state.host) state.host.error = error.message;
        if (state.client) state.client.error = error.message;
        render();
      });
    }
    return;
  }

  if (action === "share-text") {
    const source = document.getElementById(copyTarget);
    if (source) {
      shareCode(source.value || source.textContent || "", shareLabel || "Code").catch((error) => {
        if (state.host) state.host.error = error.message;
        if (state.client) state.client.error = error.message;
        render();
      });
    }
    return;
  }

  if (action === "suggest-composition" && state.host) {
    state.host.roleConfig = getSuggestedComposition(state.host.participants.length);
    state.host.error = "";
    render();
    return;
  }

  if (action === "create-invite" && state.host) {
    createHostInviteCard().catch((error) => {
      state.host.error = error.message;
      render();
    });
    return;
  }

  if (action === "remove-participant" && state.host && !state.host.game) {
    const participant = findParticipantById(state.host, participantId);
    if (!participant) return;
    if (participant.connectionId) {
      const peer = state.host.peers.get(participant.connectionId);
      if (peer?.transport) peer.transport.close();
      state.host.peers.delete(participant.connectionId);
    }
    state.host.participants = state.host.participants.filter((entry) => entry.id !== participantId);
    state.host.error = "";
    render();
    return;
  }

  if (action === "start-hosted-game" && state.host) {
    const validation = validateHostedSetup(state.host);
    if (!validation.valid) {
      state.host.error = validation.errors[0];
      render();
      return;
    }
    state.host.game = createGameFromSetup(state.host.participants.map((participant) => ({ id: participant.id, name: participant.name })), state.host.roleConfig);
    state.host.error = "";
    syncHostState();
    return;
  }

  if (action === "host-start-night") return hostActionResult(beginNight(state.host.game));
  if (action === "host-continue-night-summary") return hostActionResult(continueAfterNightSummary(state.host.game));
  if (action === "host-start-vote") return hostActionResult(startVote(state.host.game));
  if (action === "host-continue-vote-summary") return hostActionResult(continueAfterVoteSummary(state.host.game));
  if (action === "host-open-local-reveal") return hostActionResult(openCurrentReveal(state.host.game));
  if (action === "host-open-local-night") return hostActionResult(openCurrentNightTurn(state.host.game));
  if (action === "host-open-local-vote") return hostActionResult(openCurrentVoteTurn(state.host.game));
  if (action === "host-open-local-judge") return hostActionResult(openJudgeTurn(state.host.game));
  if (action === "host-open-local-hunter") return hostActionResult(openHunterTurn(state.host.game));
  if (action === "host-local-ack-reveal") return hostActionResult(acknowledgeReveal(state.host.game, getSceneParticipant(state.host)?.id));
  if (action === "host-local-night-skip") return hostActionResult(skipNightAction(state.host.game, getSceneParticipant(state.host)?.id));
  if (action === "host-local-ack-night-result") return hostActionResult(acknowledgeNightResult(state.host.game, getSceneParticipant(state.host)?.id));
  if (action === "host-local-ack-vote-result") return hostActionResult(acknowledgeVoteResult(state.host.game, getSceneParticipant(state.host)?.id));
  if (action === "host-local-ack-judge-result") return hostActionResult(acknowledgeJudgeResult(state.host.game, getSceneParticipant(state.host)?.id));
  if (action === "host-local-hunter-skip") return hostActionResult(skipHunterAction(state.host.game, getSceneParticipant(state.host)?.id));
  if (action === "host-local-ack-hunter-result") return hostActionResult(acknowledgeHunterResult(state.host.game, getSceneParticipant(state.host)?.id));

  if (action === "client-ack-reveal") return clientSend({ type: "ack-reveal" });
  if (action === "client-night-skip") return clientSend({ type: "night-skip" });
  if (action === "client-ack-night-result") return clientSend({ type: "ack-night-result" });
  if (action === "client-ack-vote-result") return clientSend({ type: "ack-vote-result" });
  if (action === "client-ack-judge-result") return clientSend({ type: "ack-judge-result" });
  if (action === "client-hunter-skip") return clientSend({ type: "hunter-skip" });
  if (action === "client-ack-hunter-result") return clientSend({ type: "ack-hunter-result" });

  if (action === "take-over-player" && state.host?.game) {
    const participant = findParticipantById(state.host, participantId);
    if (!participant || participant.control !== "remote") return;
    const peer = participant.connectionId ? state.host.peers.get(participant.connectionId) : null;
    if (peer?.transport) peer.transport.close();
    if (participant.connectionId) state.host.peers.delete(participant.connectionId);
    participant.control = "local";
    participant.connectionId = null;
    participant.connected = true;
    state.host.error = "";
    syncHostState();
  }
}

function handleSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const formType = form.dataset.form;
  if (!formType) return;
  const formData = new FormData(form);

  if (formType === "host-add-local-player" && state.host) {
    const name = sanitizePlayerName(formData.get("playerName"));
    if (!name) {
      state.host.error = "Entre un pseudo avant d'ajouter un joueur.";
      render();
      return;
    }
    if (state.host.participants.some((participant) => participant.name.toLowerCase() === name.toLowerCase())) {
      state.host.error = "Ce pseudo est deja present dans la liste.";
      render();
      return;
    }
    if (state.host.mode === "multiplayer" && state.host.participants.some((participant) => participant.control === "local")) {
      state.host.error = "Pour ce mode, une seule personne peut rester sur ce telephone.";
      render();
      return;
    }
    state.host.participants.push({ id: createId("player"), name, control: "local", connectionId: null, connected: true });
    state.host.localDraft = "";
    state.host.error = "";
    render();
    return;
  }

  if (formType === "host-apply-answer" && state.host) {
    const inviteId = form.dataset.inviteId;
    const invite = state.host.invites.find((entry) => entry.id === inviteId);
    if (!invite) return;
    invite.answerDraft = String(formData.get("answerCode") || "");
    invite.transport.applyAnswer(invite.answerDraft).then(() => {
      invite.status = "answer-applied";
      state.host.error = "";
      render();
    }).catch((error) => {
      state.host.error = error.message;
      render();
    });
    return;
  }

  if (formType === "client-join" && state.client) {
    state.client.nameDraft = String(formData.get("playerName") || "");
    state.client.offerDraft = String(formData.get("offerCode") || "");
    const cleanName = sanitizePlayerName(state.client.nameDraft);
    if (!cleanName) {
      state.client.error = "Entre ton pseudo avant de rejoindre.";
      render();
      return;
    }
    createClientConnection({
      onOpen() {
        state.client.status = "connected";
        state.client.transport.send({ type: "hello", playerName: cleanName });
        render();
      },
      onClose() {
        if (state.client) {
          state.client.status = "closed";
          state.client.error = "La connexion a ete interrompue.";
          render();
        }
      },
      onError(error) {
        if (state.client) {
          state.client.error = error.message;
          render();
        }
      },
      onMessage(message) {
        handleClientPeerMessage(message);
      },
    }, normalizeJoinCode(state.client.offerDraft)).then((transport) => {
      state.client.transport = transport;
      state.client.answerCode = transport.answerCode;
      state.client.status = "answer-ready";
      state.client.error = "";
      render();
    }).catch((error) => {
      state.client.error = error.message;
      render();
    });
    return;
  }

  if (formType === "host-local-camp-message") return hostActionResult(submitCampMessage(state.host.game, getSceneParticipant(state.host)?.id, formData.get("messageContent")));
  if (formType === "client-camp-message") return clientSend({ type: "camp-message", content: String(formData.get("messageContent") || "") });

  if (formType === "host-local-night-action") return hostActionResult(submitNightAction(state.host.game, getSceneParticipant(state.host)?.id, serializeNightAction(formData)));
  if (formType === "client-night-action") return clientSend({ type: "night-action", payload: serializeNightAction(formData) });
  if (formType === "host-local-vote-action") return hostActionResult(submitVote(state.host.game, getSceneParticipant(state.host)?.id, formData.get("targetId")));
  if (formType === "client-vote-action") return clientSend({ type: "vote-action", targetId: formData.get("targetId") });
  if (formType === "host-local-judge-action") return hostActionResult(submitJudge(state.host.game, getSceneParticipant(state.host)?.id, formData.get("decision")));
  if (formType === "client-judge-action") return clientSend({ type: "judge-action", decision: formData.get("decision") });
  if (formType === "host-local-hunter-action") return hostActionResult(submitHunter(state.host.game, getSceneParticipant(state.host)?.id, formData.get("targetId")));
  if (formType === "client-hunter-action") return clientSend({ type: "hunter-action", targetId: formData.get("targetId") });
}

function handleInput(event) {
  if (state.host && event.target.name === "playerName" && event.target.closest('[data-form="host-add-local-player"]')) {
    state.host.localDraft = event.target.value;
    return;
  }
  if (state.host && event.target.name === "answerCode" && event.target.closest('[data-form="host-apply-answer"]')) {
    const inviteId = event.target.closest("form")?.dataset.inviteId;
    const invite = state.host.invites.find((entry) => entry.id === inviteId);
    if (invite) invite.answerDraft = event.target.value;
    return;
  }
  if (state.client && event.target.name === "playerName" && event.target.closest('[data-form="client-join"]')) {
    state.client.nameDraft = event.target.value;
    return;
  }
  if (state.client && event.target.name === "offerCode" && event.target.closest('[data-form="client-join"]')) {
    state.client.offerDraft = event.target.value;
  }
}

function handleChange(event) {
  if (!state.host || state.host.game) return;
  const toggleRoleId = event.target.dataset.roleToggle;
  const countRoleId = event.target.dataset.roleCount;

  if (toggleRoleId) {
    const role = ROLE_DEFINITIONS[toggleRoleId];
    state.host.roleConfig[toggleRoleId] = event.target.checked ? (role.unique ? 1 : Math.max(1, state.host.roleConfig[toggleRoleId] || role.defaultCount)) : 0;
    state.host.error = "";
    render();
    return;
  }

  if (countRoleId) {
    const max = Math.max(state.host.participants.length, 1);
    const parsed = Number.parseInt(event.target.value, 10);
    state.host.roleConfig[countRoleId] = Number.isNaN(parsed) ? 1 : Math.min(Math.max(parsed, 1), max);
    state.host.error = "";
    render();
  }
}

function serializeNightAction(formData) {
  const actionType = String(formData.get("actionType") || "");
  if (actionType === "cupid") return { actionType, loverIds: formData.getAll("loverIds") };
  if (actionType === "sabotage") return { actionType, targetId: formData.get("targetId") };
  if (actionType === "wolf-vote") return { actionType, targetId: formData.get("targetId"), extraTargetId: formData.get("extraTargetId") || null };
  if (actionType === "seer") return { actionType, targetId: formData.get("targetId") };
  if (actionType === "spy") return { actionType };
  if (actionType === "flute") return { actionType, requiredCount: formData.get("requiredCount"), targets: formData.getAll("targets") };
  if (actionType === "witch") return { actionType, save: formData.get("save") === "on", killId: formData.get("killTargetId") || null };
  return { actionType };
}
})();
