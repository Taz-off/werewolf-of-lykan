(function () {
const {
  CAMP_THREAD_META,
  MAX_CAMP_MESSAGE_LENGTH,
  ROLE_DEFINITIONS,
  addHistory,
  appendLoverDeathText,
  buildFinalPlayers,
  buildNightTurnOrder,
  buildPublicSnapshot,
  canBigBadWolfUseExtraKill,
  canJudgeReviewVote,
  canPlayerUseCupidAction,
  computeWolfVictimFromVotes,
  createId,
  findAliveRolePlayer,
  formatList,
  getCurrentHunter,
  getCurrentJudge,
  getCurrentNightPlayer,
  getCurrentRevealPlayer,
  getCurrentVotePlayer,
  getLivingPlayers,
  getNightVictimFromWolves,
  getPlayer,
  getPlayerCamp,
  getPlayerLover,
  getRoleHunterTarget,
  isPlayerSabotaged,
  isWolfRole,
  pluralize,
  sample,
  sanitizeCampMessage,
  shuffleArray
} = window.LoupGarouData;

function ok(extra = {}) {
  return { ok: true, ...extra };
}

function fail(error) {
  return { ok: false, error };
}

function getCurrentTurnKey(game, player, camp) {
  if (!player || !camp) return null;
  if (game.scene === "night-secret" || game.scene === "night-result") {
    return `night-${game.nightNumber}-${game.night.turnIndex}-${player.id}-${camp}`;
  }
  if (game.scene === "vote-secret" || game.scene === "vote-result") {
    return `vote-${game.nightNumber}-${game.vote.turnIndex}-${player.id}-${camp}`;
  }
  return `${game.scene}-${game.nightNumber}-${player.id}-${camp}`;
}

function hasSentCampMessageThisTurn(game, player, camp) {
  const turnKey = getCurrentTurnKey(game, player, camp);
  return Boolean(turnKey && game.sentCampMessages[turnKey]);
}

function markCampMessageSent(game, player, camp) {
  const turnKey = getCurrentTurnKey(game, player, camp);
  if (turnKey) game.sentCampMessages[turnKey] = true;
}

function addCampMessage(game, player, content) {
  const camp = getPlayerCamp(player);
  if (!camp) return null;
  game.campMessageOrder += 1;
  const message = {
    id: createId("camp-message"),
    order: game.campMessageOrder,
    camp,
    content,
    authorName: camp === "wolves" ? player.name : null,
  };
  game.campMessages[camp].push(message);
  return message;
}

function getRoleHunterWinner(game) {
  return game.players.find((player) => {
    if (player.role !== "rolehunter" || !player.roleHunterTargetId) return false;
    const target = getPlayer(game, player.roleHunterTargetId);
    return Boolean(target && !target.alive);
  }) || null;
}

function getRoleHunterVictory(game) {
  const roleHunterWinner = getRoleHunterWinner(game);
  if (!roleHunterWinner) return null;
  const target = getRoleHunterTarget(game, roleHunterWinner);
  return {
    key: "rolehunter",
    title: "Victoire du Chasseur de role",
    description: `${roleHunterWinner.name} voit sa cible ${target ? target.name : "secrete"} mourir et gagne immediatement.`,
  };
}

function applyDeaths(game, targetIds, source) {
  const actualDeaths = [];
  const pendingIds = [...new Set(targetIds)];
  const resolvedIds = new Set();

  while (pendingIds.length) {
    const targetId = pendingIds.shift();
    if (resolvedIds.has(targetId)) continue;
    resolvedIds.add(targetId);
    const player = getPlayer(game, targetId);
    if (!player || !player.alive) continue;

    player.alive = false;
    player.deathTurn = `${source}-${game.nightNumber}-${game.dayVoteCount}`;
    actualDeaths.push(player);
    if (isWolfRole(player.role)) game.hasDeadWolf = true;

    const lover = getPlayerLover(game, player.id);
    if (lover && lover.alive && !resolvedIds.has(lover.id)) pendingIds.push(lover.id);
  }

  return actualDeaths;
}

function queueHunterIfNeeded(game, deaths, source) {
  const hunter = deaths.find((player) => player.role === "hunter" && !player.hunterShotUsed);
  if (!hunter) return false;
  if (source === "night" && isPlayerSabotaged(game, hunter.id)) return false;
  game.hunter = { hunterId: hunter.id, source, resultMessage: null, shotTargetId: null, nextScene: null };
  return true;
}

function finalizeGameOver(game, winner) {
  game.winner = winner;
  game.summary = null;
  game.postSummary = null;
  game.scene = "game-over";
}

function checkVictory(game) {
  const livingPlayers = getLivingPlayers(game);
  const livingWolves = livingPlayers.filter((player) => isWolfRole(player.role));
  const livingFlutist = livingPlayers.find((player) => player.role === "flute");
  const roleHunterVictory = getRoleHunterVictory(game);
  const loversAlive = game.lovers.length === 2 && livingPlayers.length === 2 && game.lovers.every((loverId) => livingPlayers.some((player) => player.id === loverId));

  if (roleHunterVictory) return roleHunterVictory;
  if (loversAlive) {
    const lovers = game.lovers.map((loverId) => getPlayer(game, loverId)).filter(Boolean);
    return { key: "lovers", title: "Victoire des amoureux", description: `${formatList(lovers.map((player) => player.name))} survivent seuls et gagnent ensemble.` };
  }
  if (livingFlutist && livingPlayers.length > 1 && livingPlayers.every((player) => player.id === livingFlutist.id || player.enchanted)) {
    return { key: "flute", title: "Victoire du Joueur de Flute", description: "Tous les autres survivants sont enchantes." };
  }
  if (livingWolves.length === 0) return { key: "village", title: "Victoire du village", description: "Tous les Loups-Garous ont ete elimines." };
  if (livingWolves.length >= livingPlayers.length - livingWolves.length) {
    return { key: "wolves", title: "Victoire des Loups-Garous", description: "Les loups sont au moins aussi nombreux que les autres survivants." };
  }
  return null;
}

function prepareNextNightIntro(game) {
  game.scene = "night-intro";
  game.summary = null;
  game.postSummary = null;
  game.vote = null;
  game.judge = null;
  game.hunter = null;
}

function resolveNight(game) {
  if (!game.night.wolfVictimId) game.night.wolfVictimId = computeWolfVictimFromVotes(game);

  const wolfVictimId = getNightVictimFromWolves(game);
  const witch = findAliveRolePlayer(game, "witch");
  const witchCanAct = witch && !isPlayerSabotaged(game, witch.id);
  let savedTargetId = null;
  let witchKillId = null;

  if (witchCanAct && game.night.witchChoice.save && wolfVictimId && !game.witchState.healUsed) {
    savedTargetId = wolfVictimId;
    game.witchState.healUsed = true;
  }

  if (witchCanAct && game.night.witchChoice.killId && !game.witchState.killUsed) {
    const target = getPlayer(game, game.night.witchChoice.killId);
    if (target && target.alive) {
      witchKillId = target.id;
      game.witchState.killUsed = true;
    }
  }

  const flutist = findAliveRolePlayer(game, "flute");
  if (flutist && !isPlayerSabotaged(game, flutist.id)) {
    game.night.fluteTargets.forEach((targetId) => {
      const target = getPlayer(game, targetId);
      if (target && target.alive) target.enchanted = true;
    });
  }

  const deathIds = [];
  if (wolfVictimId && wolfVictimId !== savedTargetId) deathIds.push(wolfVictimId);
  if (game.night.bigBadWolfVictimId) deathIds.push(game.night.bigBadWolfVictimId);
  if (witchKillId) deathIds.push(witchKillId);

  const deaths = applyDeaths(game, [...new Set(deathIds)], "night");
  const names = deaths.map((player) => player.name);
  const text = names.length ? `Cette nuit, ${formatList(names)} ${names.length > 1 ? "sont morts" : "est mort"}.` : "Cette nuit, personne n'est mort.";

  game.summary = { title: `Fin de la nuit ${game.nightNumber}`, text };
  game.scene = "night-summary";
  addHistory(game, `Nuit ${game.nightNumber}`, text);

  const roleHunterVictory = getRoleHunterVictory(game);
  if (roleHunterVictory) {
    game.postSummary = { type: "special-win", winner: roleHunterVictory };
    return;
  }

  game.postSummary = queueHunterIfNeeded(game, deaths, "night")
    ? { type: "hunter", nextScene: "discussion" }
    : { type: "route-after-night" };
}

function canPlayerTakeNightTurn(game, player) {
  if (!player || !player.alive) return false;

  if (player.role === "saboteur") {
    return getLivingPlayers(game).some((candidate) => candidate.id !== player.id);
  }

  if (canPlayerUseCupidAction(game, player)) {
    return game.players.length >= 2;
  }

  if (player.role === "flute") {
    return !isPlayerSabotaged(game, player.id) && getLivingPlayers(game).some((candidate) => candidate.id !== player.id);
  }

  if (player.role === "seer") {
    return !isPlayerSabotaged(game, player.id) && getLivingPlayers(game).some((candidate) => candidate.id !== player.id);
  }

  if (isWolfRole(player.role)) {
    return !isPlayerSabotaged(game, player.id) && getLivingPlayers(game).some((candidate) => !isWolfRole(candidate.role));
  }

  if (player.role === "spy") {
    return !isPlayerSabotaged(game, player.id) && game.campMessages.wolves.length > 0;
  }

  if (player.role === "witch") {
    if (isPlayerSabotaged(game, player.id)) return false;
    const wolfVictimId = getNightVictimFromWolves(game);
    const canSave = Boolean(wolfVictimId && !game.witchState.healUsed);
    const canKill = !game.witchState.killUsed && getLivingPlayers(game).some((candidate) => candidate.id !== player.id && candidate.id !== wolfVictimId);
    return canSave || canKill;
  }

  return false;
}

// Skip night steps that have no effect so the mobile flow stays short and readable.
function routeToNextNightTurn(game) {
  while (game.night && game.night.turnIndex < game.night.order.length) {
    const player = getCurrentNightPlayer(game);
    if (canPlayerTakeNightTurn(game, player)) {
      game.scene = "night-pass";
      return;
    }
    game.night.turnIndex += 1;
  }

  resolveNight(game);
}

function moveToNextNightTurn(game) {
  game.night.privateMessage = null;
  game.night.turnIndex += 1;
  routeToNextNightTurn(game);
}

function queueJudgeIfNeeded(game, eliminatedId) {
  if (!canJudgeReviewVote(game, eliminatedId)) return false;
  const judge = findAliveRolePlayer(game, "judge");
  game.judge = { judgeId: judge.id, targetId: eliminatedId, cancelVote: false, resultMessage: null };
  game.scene = "judge-pass";
  return true;
}

function finalizeVoteResolution(game, { canceledByJudge = false } = {}) {
  const pendingResolution = game.vote?.pendingResolution || { eliminatedId: null, firstVote: game.dayVoteCount === 0 };
  const { eliminatedId, firstVote } = pendingResolution;
  let deaths = [];
  let text;
  let winner = null;

  if (canceledByJudge && eliminatedId) {
    const sparedPlayer = getPlayer(game, eliminatedId);
    text = sparedPlayer ? `Le vote est annule. ${sparedPlayer.name} est epargne.` : "Le vote est annule. Personne n'est elimine.";
  } else if (eliminatedId) {
    deaths = applyDeaths(game, [eliminatedId], "vote");
    const eliminated = deaths.find((player) => player.id === eliminatedId) || getPlayer(game, eliminatedId);
    text = appendLoverDeathText(`${eliminated.name} est elimine par le vote du village.`, deaths, eliminatedId);
    if (firstVote && eliminated.role === "angel") {
      winner = { key: "angel", title: "Victoire de l'Ange", description: "L'Ange a ete elimine lors du tout premier vote de jour." };
    } else if (eliminated.role === "jester") {
      winner = { key: "jester", title: "Victoire du Bouffon", description: `${eliminated.name} a ete elimine directement par le vote du village et gagne immediatement.` };
    }
  } else {
    text = "Egalite au vote: personne n'est elimine.";
  }

  addHistory(game, `Vote du jour ${game.nightNumber}`, text);
  game.summary = { title: `Resultat du vote ${game.nightNumber}`, text };
  game.scene = "vote-summary";
  game.dayVoteCount += 1;
  game.angelCanWin = false;
  game.vote.pendingResolution = null;

  if (!winner) winner = getRoleHunterVictory(game);
  if (winner) {
    game.postSummary = { type: "special-win", winner };
    return;
  }

  game.postSummary = queueHunterIfNeeded(game, deaths, "vote")
    ? { type: "hunter", nextScene: "night-intro" }
    : { type: "route-after-vote" };
}

function resolveVote(game) {
  const counts = {};
  Object.values(game.vote.votes).forEach((targetId) => {
    counts[targetId] = (counts[targetId] || 0) + 1;
  });
  const entries = Object.entries(counts);
  const maxVotes = entries.length ? Math.max(...entries.map((entry) => entry[1])) : 0;
  const leaders = entries.filter((entry) => entry[1] === maxVotes).map((entry) => entry[0]);
  game.vote.pendingResolution = { eliminatedId: leaders.length === 1 ? leaders[0] : null, firstVote: game.dayVoteCount === 0 };
  if (!queueJudgeIfNeeded(game, game.vote.pendingResolution.eliminatedId)) finalizeVoteResolution(game);
}

function finishJudgeTurn(game) {
  const canceledByJudge = Boolean(game.judge?.cancelVote);
  game.judge = null;
  finalizeVoteResolution(game, { canceledByJudge });
}

function finishHunterTurn(game) {
  const hunterState = game.hunter;
  const hunter = getPlayer(game, hunterState.hunterId);
  if (hunter && hunterState.shotTargetId) {
    const deaths = applyDeaths(game, [hunterState.shotTargetId], "hunter");
    if (deaths.length) {
      const target = deaths.find((player) => player.id === hunterState.shotTargetId) || deaths[0];
      addHistory(game, "Dernier tir", appendLoverDeathText(`${hunter.name} emporte ${target.name} dans sa chute.`, deaths, hunterState.shotTargetId));
    }
  }
  if (hunter) hunter.hunterShotUsed = true;
  const winner = checkVictory(game);
  if (winner) {
    finalizeGameOver(game, winner);
    return;
  }
  game.scene = hunterState.nextScene;
  game.hunter = null;
  game.summary = null;
  game.postSummary = null;
}

function openCurrentReveal(game) {
  if (game.scene !== "reveal-pass") return fail("La revelation secrete n'est pas disponible.");
  game.scene = "reveal-secret";
  return ok();
}

function acknowledgeReveal(game, playerId) {
  if (game.scene !== "reveal-secret") return fail("Aucune revelation secrete a confirmer.");
  const player = getCurrentRevealPlayer(game);
  if (!player || player.id !== playerId) return fail("Ce n'est pas ton role a confirmer.");
  game.revealIndex += 1;
  if (game.revealIndex < game.revealOrder.length) game.scene = "reveal-pass";
  else prepareNextNightIntro(game);
  return ok();
}

function beginNight(game) {
  if (game.scene !== "night-intro") return fail("La nuit ne peut pas commencer maintenant.");
  game.nightNumber += 1;
  game.summary = null;
  game.postSummary = null;
  game.night = {
    order: buildNightTurnOrder(game),
    turnIndex: 0,
    sabotageTargetId: null,
    wolfVictimId: null,
    bigBadWolfVictimId: null,
    wolfVotes: {},
    fluteTargets: [],
    witchChoice: { save: false, killId: null },
    privateMessage: null,
  };
  routeToNextNightTurn(game);
  return ok();
}

function openCurrentNightTurn(game) {
  if (game.scene !== "night-pass") return fail("Le passage nocturne n'est pas pret.");
  game.scene = "night-secret";
  return ok();
}

function submitCampMessage(game, playerId, rawContent) {
  if (game.scene !== "night-secret") return fail("Le fil prive n'est pas disponible.");
  const player = getCurrentNightPlayer(game);
  if (!player || player.id !== playerId) return fail("Ce fil n'est pas disponible pour ce joueur.");
  const camp = getPlayerCamp(player);
  const content = sanitizeCampMessage(rawContent);
  if (!camp) return fail("Aucun fil prive n'est disponible.");
  if (hasSentCampMessageThisTurn(game, player, camp)) return fail("Un seul message est autorise dans ce fil pendant ce tour.");
  if (!content) return fail("Ecris un message avant de l'envoyer.");
  addCampMessage(game, player, content.slice(0, MAX_CAMP_MESSAGE_LENGTH));
  markCampMessageSent(game, player, camp);
  return ok();
}

function skipNightAction(game, playerId) {
  if (game.scene !== "night-secret") return fail("Aucune action nocturne a terminer.");
  const player = getCurrentNightPlayer(game);
  if (!player || player.id !== playerId) return fail("Ce n'est pas ton passage nocturne.");
  game.night.privateMessage = { text: "Aucune action publique n'a ete revelee.", detail: "Attends maintenant le passage suivant." };
  game.scene = "night-result";
  return ok();
}

function submitNightAction(game, playerId, payload) {
  if (game.scene !== "night-secret") return fail("Aucune action nocturne n'est attendue.");
  const player = getCurrentNightPlayer(game);
  if (!player || player.id !== playerId) return fail("Ce n'est pas ton passage nocturne.");

  if (payload.actionType === "cupid") {
    const selectedIds = [...new Set(payload.loverIds || [])];
    const selectedPlayers = selectedIds.map((candidateId) => getPlayer(game, candidateId)).filter(Boolean);
    if (!canPlayerUseCupidAction(game, player)) return fail("Cette action n'est pas disponible pour ce joueur.");
    if (selectedIds.length !== 2 || selectedPlayers.length !== 2) return fail("Choisis exactement deux joueurs differents a lier.");
    game.lovers = selectedIds;
    game.cupidUsed = true;
    game.night.privateMessage = { text: "Tes amoureux sont lies.", detail: "Ils decouvriront leur partenaire plus tard sur leurs ecrans secrets." };
  } else if (payload.actionType === "sabotage") {
    const target = getPlayer(game, payload.targetId);
    if (!target || !target.alive || target.id === player.id) return fail("Choisis une cible a saboter.");
    game.night.sabotageTargetId = target.id;
    game.night.privateMessage = { text: "Ton sabotage est enregistre.", detail: "Le pouvoir vise ne fonctionnera pas cette nuit." };
  } else if (payload.actionType === "wolf-vote") {
    const target = getPlayer(game, payload.targetId);
    const extraTargetId = payload.extraTargetId || null;
    const extraTarget = extraTargetId ? getPlayer(game, extraTargetId) : null;
    if (!isWolfRole(player.role) || !player.alive) return fail("Cette action n'est pas disponible pour ce joueur.");
    if (!target || !target.alive || isWolfRole(target.role)) return fail("Choisis une victime valide.");
    if (extraTargetId && (!canBigBadWolfUseExtraKill(game, player) || !extraTarget || !extraTarget.alive || isWolfRole(extraTarget.role))) {
      return fail("Choisis une cible supplementaire valide.");
    }
    game.night.wolfVotes[player.id] = target.id;
    if (canBigBadWolfUseExtraKill(game, player)) game.night.bigBadWolfVictimId = extraTargetId || null;
    game.night.privateMessage = { text: "Ton choix est enregistre.", detail: extraTargetId ? "La victime principale et l'action supplementaire seront resolues en fin de nuit." : "Le resultat final sera resolu en fin de nuit." };
  } else if (payload.actionType === "seer") {
    const target = getPlayer(game, payload.targetId);
    if (!target || !target.alive || target.id === player.id) return fail("Choisis un joueur a observer.");
    game.night.privateMessage = { text: `${target.name} est ${ROLE_DEFINITIONS[target.role].name}.`, detail: "Memorise cette information puis attends la suite." };
  } else if (payload.actionType === "spy") {
    if (player.role !== "spy" || isPlayerSabotaged(game, player.id)) return fail("Cette interception n'est pas disponible pour ce joueur.");
    if (!game.campMessages.wolves.length) return fail("Aucun message des loups n'est disponible a intercepter.");
    const interceptedMessage = sample(game.campMessages.wolves);
    game.night.privateMessage = { text: "Tu interceptes un message des loups.", detail: `Message lu: "${interceptedMessage.content}"` };
  } else if (payload.actionType === "flute") {
    const requiredCount = Number.parseInt(payload.requiredCount, 10);
    const selectedIds = [...new Set(payload.targets || [])];
    const areTargetsValid = selectedIds.every((targetId) => {
      const target = getPlayer(game, targetId);
      return target && target.alive && target.id !== player.id;
    });
    if (selectedIds.length !== requiredCount || !areTargetsValid) return fail(`Choisis exactement ${requiredCount} ${pluralize(requiredCount, "joueur")}.`);
    game.night.fluteTargets = selectedIds;
    game.night.privateMessage = { text: "Tes cibles seront enchantees en fin de nuit.", detail: "Le groupe ne voit rien publiquement pour l'instant." };
  } else if (payload.actionType === "witch") {
    const save = Boolean(payload.save);
    const killId = payload.killId || null;
    const killTarget = killId ? getPlayer(game, killId) : null;
    const wolfVictimId = getNightVictimFromWolves(game);
    if (killId && (!killTarget || !killTarget.alive || killTarget.id === player.id || killTarget.id === wolfVictimId)) {
      return fail("Choisis une cible valide pour la potion de mort.");
    }
    game.night.witchChoice = { save, killId };
    game.night.privateMessage = { text: save || killId ? "Tes potions sont pretes." : "Tu conserves tes potions.", detail: "Le resultat sera applique en fin de nuit." };
  } else {
    return fail("Action nocturne inconnue.");
  }

  game.scene = "night-result";
  return ok();
}

function acknowledgeNightResult(game, playerId) {
  if (game.scene !== "night-result") return fail("Aucun resultat nocturne a confirmer.");
  const player = getCurrentNightPlayer(game);
  if (!player || player.id !== playerId) return fail("Ce n'est pas ton resultat nocturne.");
  moveToNextNightTurn(game);
  return ok();
}

function continueAfterNightSummary(game) {
  if (game.scene !== "night-summary") return fail("Aucun resume de nuit a continuer.");
  if (game.postSummary?.winner) {
    finalizeGameOver(game, game.postSummary.winner);
    return ok();
  }
  if (game.postSummary?.type === "hunter") {
    game.hunter.nextScene = game.postSummary.nextScene;
    game.scene = "hunter-pass";
    return ok();
  }
  const winner = checkVictory(game);
  if (winner) {
    finalizeGameOver(game, winner);
    return ok();
  }
  game.scene = "discussion";
  game.summary = null;
  game.postSummary = null;
  return ok();
}

function startVote(game) {
  if (game.scene !== "discussion") return fail("Le vote ne peut pas commencer maintenant.");
  game.vote = { order: shuffleArray(getLivingPlayers(game).map((player) => player.id)), turnIndex: 0, votes: {}, privateMessage: null, pendingResolution: null };
  game.judge = null;
  game.scene = "vote-pass";
  return ok();
}

function openCurrentVoteTurn(game) {
  if (game.scene !== "vote-pass") return fail("Le vote secret n'est pas pret.");
  game.scene = "vote-secret";
  return ok();
}

function submitVote(game, playerId, targetId) {
  if (game.scene !== "vote-secret") return fail("Aucun vote secret n'est attendu.");
  const player = getCurrentVotePlayer(game);
  if (!player || player.id !== playerId) return fail("Ce n'est pas ton tour de vote.");
  const target = getPlayer(game, targetId);
  if (!target || !target.alive || target.id === player.id) return fail("Choisis un joueur a eliminer.");
  game.vote.votes[player.id] = targetId;
  game.vote.privateMessage = "Ton vote a bien ete enregistre.";
  game.scene = "vote-result";
  return ok();
}

function acknowledgeVoteResult(game, playerId) {
  if (game.scene !== "vote-result") return fail("Aucun resultat de vote a confirmer.");
  const player = getCurrentVotePlayer(game);
  if (!player || player.id !== playerId) return fail("Ce n'est pas ton resultat de vote.");
  game.vote.turnIndex += 1;
  game.vote.privateMessage = null;
  if (game.vote.turnIndex < game.vote.order.length) {
    game.scene = "vote-pass";
    return ok();
  }
  resolveVote(game);
  return ok();
}

function continueAfterVoteSummary(game) {
  if (game.scene !== "vote-summary") return fail("Aucun resume de vote a continuer.");
  if (game.postSummary?.winner) {
    finalizeGameOver(game, game.postSummary.winner);
    return ok();
  }
  if (game.postSummary?.type === "hunter") {
    game.hunter.nextScene = game.postSummary.nextScene;
    game.scene = "hunter-pass";
    return ok();
  }
  const winner = checkVictory(game);
  if (winner) {
    finalizeGameOver(game, winner);
    return ok();
  }
  prepareNextNightIntro(game);
  return ok();
}

function openJudgeTurn(game) {
  if (game.scene !== "judge-pass") return fail("Le juge ne peut pas agir maintenant.");
  game.scene = "judge-secret";
  return ok();
}

function submitJudge(game, playerId, decision) {
  if (game.scene !== "judge-secret") return fail("Aucune decision du juge n'est attendue.");
  const judge = getCurrentJudge(game);
  if (!judge || judge.id !== playerId) return fail("Ce n'est pas le tour du juge.");
  if (decision !== "keep" && decision !== "cancel") return fail("Choisis si tu annules le vote ou non.");
  game.judge.cancelVote = decision === "cancel";
  if (game.judge.cancelVote) {
    game.judgePowerUsed = true;
    game.judge.resultMessage = "Le vote sera annule en secret. Ton pouvoir est maintenant consomme.";
  } else {
    game.judge.resultMessage = "Tu laisses le vote suivre son cours. Ton pouvoir reste disponible.";
  }
  game.scene = "judge-result";
  return ok();
}

function acknowledgeJudgeResult(game, playerId) {
  if (game.scene !== "judge-result") return fail("Aucun resultat du juge a confirmer.");
  const judge = getCurrentJudge(game);
  if (!judge || judge.id !== playerId) return fail("Ce n'est pas ton resultat de juge.");
  finishJudgeTurn(game);
  return ok();
}

function openHunterTurn(game) {
  if (game.scene !== "hunter-pass") return fail("Le chasseur ne peut pas agir maintenant.");
  game.scene = "hunter-secret";
  return ok();
}

function skipHunterAction(game, playerId) {
  if (game.scene !== "hunter-secret") return fail("Aucun dernier tir n'est attendu.");
  const hunter = getCurrentHunter(game);
  if (!hunter || hunter.id !== playerId) return fail("Ce n'est pas ton dernier tir.");
  game.hunter.resultMessage = "Aucune cible n'etait encore vivante.";
  game.scene = "hunter-result";
  return ok();
}

function submitHunter(game, playerId, targetId) {
  if (game.scene !== "hunter-secret") return fail("Aucun dernier tir n'est attendu.");
  const hunter = getCurrentHunter(game);
  if (!hunter || hunter.id !== playerId) return fail("Ce n'est pas ton dernier tir.");
  const target = getPlayer(game, targetId);
  if (!target || !target.alive || target.id === hunter.id) return fail("Choisis une cible encore vivante.");
  const lover = getPlayerLover(game, target.id);
  game.hunter.shotTargetId = targetId;
  game.hunter.resultMessage = lover && lover.alive ? `${target.name} sera elimine immediatement, et ${lover.name} mourra aussi de chagrin.` : `${target.name} sera elimine immediatement.`;
  game.scene = "hunter-result";
  return ok();
}

function acknowledgeHunterResult(game, playerId) {
  if (game.scene !== "hunter-result") return fail("Aucun resultat du chasseur a confirmer.");
  const hunter = getCurrentHunter(game);
  if (!hunter || hunter.id !== playerId) return fail("Ce n'est pas ton resultat de chasseur.");
  finishHunterTurn(game);
  return ok();
}

function buildWaitingView(game, player) {
  return {
    kind: "waiting",
    title: player.alive ? "En attente des autres joueurs" : "Tu es elimine",
    text: player.alive ? "Garde cet ecran pour toi et attends simplement le prochain appel." : "Tu n'agis plus, mais tu peux suivre la fin de la partie.",
  };
}

function buildCampThreadView(game, player) {
  const camp = getPlayerCamp(player);
  const meta = camp ? CAMP_THREAD_META[camp] : null;
  if (!camp || !meta) return null;
  return {
    camp,
    title: meta.title,
    description: meta.description,
    emptyText: meta.emptyText,
    placeholder: meta.placeholder,
    submitLabel: meta.submitLabel,
    maxLength: MAX_CAMP_MESSAGE_LENGTH,
    canSend: !hasSentCampMessageThisTurn(game, player, camp),
    sentLabel: hasSentCampMessageThisTurn(game, player, camp) ? "Message de ce tour deja envoye." : "",
    messages: (game.campMessages[camp] || []).map((message) => ({ id: message.id, authorName: message.authorName, content: message.content })),
  };
}

function buildNightActionDescriptor(game, player) {
  const campThread = buildCampThreadView(game, player);
  if (player.role === "saboteur") {
    const targets = getLivingPlayers(game).filter((candidate) => candidate.id !== player.id);
    return targets.length ? { type: "sabotage", noticeText: "Choisis un joueur a saboter. Son pouvoir nocturne ne fonctionnera pas cette nuit.", noticeKind: "info", campThread, targets: targets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Vivant" })) } : { type: "none", noticeText: "Aucune cible valide cette nuit. Tu peux tout de meme consulter le fil de ton camp.", noticeKind: "info", campThread };
  }
  if (canPlayerUseCupidAction(game, player)) return { type: "cupid", noticeText: "Choisis deux joueurs differents a lier en secret.", noticeKind: "info", campThread, requiredCount: 2, targets: game.players.map((target) => ({ id: target.id, name: target.name, detail: target.alive ? "Disponible" : "Mort" })) };
  if (isWolfRole(player.role)) {
    if (isPlayerSabotaged(game, player.id)) return { type: "none", noticeText: "Ton action pour cette etape est bloquee. Tu peux toujours utiliser le fil prive.", noticeKind: "error", campThread };
    const targets = getLivingPlayers(game).filter((candidate) => !isWolfRole(candidate.role));
    return targets.length ? { type: "wolf-vote", noticeText: player.role === "bigbadwolf" ? (canBigBadWolfUseExtraKill(game, player) ? "Choisis la victime du camp, puis ajoute si tu veux une victime supplementaire." : "Choisis la victime du camp en secret.") : "Choisis une cible en secret. Tous les choix de cette etape seront comptes en fin de nuit.", noticeKind: "info", campThread, canExtraKill: canBigBadWolfUseExtraKill(game, player), targets: targets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Vivant" })) } : { type: "none", noticeText: "Aucune cible valide n'est disponible a cette etape.", noticeKind: "info", campThread };
  }
  if (player.role === "seer") {
    if (isPlayerSabotaged(game, player.id)) return { type: "none", noticeText: "La nuit brouille ta vision. Tu ne vois rien cette fois, mais tu peux toujours laisser un message a ton camp.", noticeKind: "error", campThread };
    const targets = getLivingPlayers(game).filter((candidate) => candidate.id !== player.id);
    return targets.length ? { type: "seer", noticeText: "Choisis un joueur vivant pour reveler son role exact.", noticeKind: "info", campThread, targets: targets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Vivant" })) } : { type: "none", noticeText: "Personne a observer cette nuit. Tu peux tout de meme ecrire a ton camp.", noticeKind: "info", campThread };
  }
  if (player.role === "spy") {
    if (isPlayerSabotaged(game, player.id)) return { type: "none", noticeText: "Tu as ete sabote cette nuit. Tu ne peux pas intercepter les loups, mais tu peux toujours ecrire a ton camp.", noticeKind: "error", campThread };
    return game.campMessages.wolves.length ? { type: "spy", noticeText: "Intercepte un message choisi au hasard dans le fil des loups. Son auteur restera cache.", noticeKind: "info", campThread } : { type: "none", noticeText: "Aucun message des loups n'est encore disponible a intercepter cette nuit.", noticeKind: "info", campThread };
  }
  if (player.role === "flute") {
    if (isPlayerSabotaged(game, player.id)) return { type: "none", noticeText: "Tes notes se perdent dans la nuit. Personne n'est enchante, mais tu peux toujours utiliser le fil de ton camp.", noticeKind: "error", campThread };
    const targets = getLivingPlayers(game).filter((candidate) => candidate.id !== player.id);
    const requiredCount = Math.min(2, targets.length);
    return requiredCount ? { type: "flute", noticeText: `Choisis ${requiredCount} ${pluralize(requiredCount, "joueur")} a enchanter.`, noticeKind: "info", campThread, requiredCount, targets: targets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Disponible" })) } : { type: "none", noticeText: "Aucune cible disponible pour la flute cette nuit. Tu peux tout de meme laisser un message.", noticeKind: "info", campThread };
  }
  if (player.role === "witch") {
    if (isPlayerSabotaged(game, player.id)) return { type: "none", noticeText: "Tu es sabotee cette nuit. Aucune potion ne peut etre utilisee, mais tu peux toujours ecrire a ton camp.", noticeKind: "error", campThread };
    const wolfVictimId = getNightVictimFromWolves(game);
    const wolfVictim = wolfVictimId ? getPlayer(game, wolfVictimId) : null;
    const canSave = Boolean(wolfVictim && !game.witchState.healUsed);
    const killTargets = getLivingPlayers(game).filter((candidate) => candidate.id !== player.id && candidate.id !== wolfVictimId);
    const canKill = !game.witchState.killUsed && killTargets.length > 0;
    return canSave || canKill ? { type: "witch", noticeText: wolfVictim ? `Les loups visent ${wolfVictim.name}.` : "Les loups n'ont designe aucune victime certaine pour l'instant.", noticeKind: "info", campThread, canSave, canKill, saveLabel: wolfVictim ? `Utiliser la potion de vie pour sauver ${wolfVictim.name}` : "", saveSpent: game.witchState.healUsed, killSpent: game.witchState.killUsed, killTargets: killTargets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Vivant" })) } : { type: "none", noticeText: "Aucune action disponible cette nuit. Tes potions sont epuisees ou sans cible valide.", noticeKind: "info", campThread };
  }
  return { type: "none", noticeText: "Aucune action a cette etape. Utilise le fil de ton camp puis termine ton passage.", noticeKind: "info", campThread };
}

function buildPlayerView(game, playerId) {
  const player = getPlayer(game, playerId);
  if (!player) return null;
  const role = ROLE_DEFINITIONS[player.role];
  const lover = getPlayerLover(game, player.id);
  const roleHunterTarget = getRoleHunterTarget(game, player);
  const baseView = { playerId: player.id, playerName: player.name, playerAlive: player.alive, roleName: role.name, loverName: lover ? lover.name : null, roleHunterTargetName: roleHunterTarget ? roleHunterTarget.name : null, publicState: buildPublicSnapshot(game) };

  if (game.scene === "reveal-secret") {
    const currentPlayer = getCurrentRevealPlayer(game);
    if (currentPlayer && currentPlayer.id === playerId) return { ...baseView, kind: "role-reveal", title: player.name, text: "Lis ton role en secret puis confirme quand tu es pret.", roleDescription: role.revealDescription, roleObjective: role.objective };
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "night-secret") {
    const currentPlayer = getCurrentNightPlayer(game);
    if (currentPlayer && currentPlayer.id === playerId) return { ...baseView, kind: "night-action", title: "C'est a toi", text: "Fais ton choix en secret puis confirme.", action: buildNightActionDescriptor(game, player) };
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "night-result") {
    const currentPlayer = getCurrentNightPlayer(game);
    if (currentPlayer && currentPlayer.id === playerId) return { ...baseView, kind: "night-result", title: game.night.privateMessage?.text || "Etape terminee", text: game.night.privateMessage?.detail || "Ton passage est termine." };
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "vote-secret") {
    const currentPlayer = getCurrentVotePlayer(game);
    if (currentPlayer && currentPlayer.id === playerId) {
      const targets = getLivingPlayers(game).filter((candidate) => candidate.id !== player.id);
      return { ...baseView, kind: "vote-action", title: "Vote secret", text: "Choisis un joueur puis confirme sans parler.", targets: targets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Vivant" })) };
    }
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "vote-result") {
    const currentPlayer = getCurrentVotePlayer(game);
    if (currentPlayer && currentPlayer.id === playerId) return { ...baseView, kind: "vote-result", title: "Vote enregistre", text: game.vote.privateMessage || "Ton vote est memorise." };
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "judge-secret") {
    const judge = getCurrentJudge(game);
    if (judge && judge.id === playerId) {
      const target = game.judge ? getPlayer(game, game.judge.targetId) : null;
      return { ...baseView, kind: "judge-action", title: "Decision du Juge", text: target ? `Le vote eliminerait ${target.name}. Veux-tu annuler cette elimination ?` : "Le vote a designe une cible. Veux-tu annuler cette elimination ?" };
    }
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "judge-result") {
    const judge = getCurrentJudge(game);
    if (judge && judge.id === playerId) return { ...baseView, kind: "judge-result", title: "Decision enregistree", text: game.judge?.resultMessage || "Ta decision est memorisee." };
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "hunter-secret") {
    const hunter = getCurrentHunter(game);
    if (hunter && hunter.id === playerId) {
      const targets = getLivingPlayers(game).filter((candidate) => candidate.id !== hunter.id);
      return { ...baseView, kind: "hunter-action", title: "Dernier tir", text: "Choisis un joueur vivant a emporter avec toi.", targets: targets.map((target) => ({ id: target.id, name: target.name, detail: target.enchanted ? "Deja enchante" : "Vivant" })) };
    }
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "hunter-result") {
    const hunter = getCurrentHunter(game);
    if (hunter && hunter.id === playerId) return { ...baseView, kind: "hunter-result", title: "Action terminee", text: game.hunter?.resultMessage || "Le dernier tir est resolu." };
    return { ...baseView, ...buildWaitingView(game, player) };
  }
  if (game.scene === "night-summary" || game.scene === "vote-summary") return { ...baseView, kind: "public-summary", title: game.summary?.title || "Resume", text: game.summary?.text || "" };
  if (game.scene === "discussion") return { ...baseView, kind: "public-discussion", title: `Jour ${game.nightNumber}`, text: "Discutez librement jusqu'a l'ouverture du vote." };
  if (game.scene === "night-intro") return { ...baseView, kind: "public-intro", title: game.nightNumber === 0 ? "La partie va commencer" : "La nuit tombe", text: "Attends que ton ecran prive apparaisse." };
  if (game.scene === "game-over") return { ...baseView, kind: "game-over", title: game.winner.title, text: game.winner.description, finalPlayers: buildFinalPlayers(game) };
  return { ...baseView, ...buildWaitingView(game, player) };
}

window.LoupGarouFlow = { openCurrentReveal, acknowledgeReveal, beginNight, openCurrentNightTurn, submitCampMessage, skipNightAction, submitNightAction, acknowledgeNightResult, continueAfterNightSummary, startVote, openCurrentVoteTurn, submitVote, acknowledgeVoteResult, continueAfterVoteSummary, openJudgeTurn, submitJudge, acknowledgeJudgeResult, openHunterTurn, skipHunterAction, submitHunter, acknowledgeHunterResult, buildPlayerView };
})();
