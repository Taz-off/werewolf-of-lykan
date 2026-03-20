(function () {
const MIN_PLAYERS = 5;
const MAX_CAMP_MESSAGE_LENGTH = 180;
const NIGHT_WOLF_PHASE_ID = "__night-wolf-phase__";
const NIGHT_PASSIVE_PHASE_ID = "__night-passive-phase__";

const ROLE_ORDER = [
  "werewolf",
  "bigbadwolf",
  "seer",
  "witch",
  "spy",
  "hunter",
  "judge",
  "cupid",
  "villager",
  "angel",
  "jester",
  "flute",
  "saboteur",
  "rolehunter",
];

const ROLE_DEFINITIONS = {
  werewolf: { id: "werewolf", name: "Loup-Garou", team: "loups", unique: false, defaultCount: 1, setupDescription: "Vote la nuit pour choisir une victime avec les autres loups.", revealDescription: "Tu votes en secret chaque nuit pour une victime. Les votes des loups sont ensuite fusionnes.", objective: "Eliminer le village jusqu'a etre au moins aussi nombreux que les autres survivants." },
  bigbadwolf: { id: "bigbadwolf", name: "Grand Mechant Loup", team: "loups", unique: true, defaultCount: 1, setupDescription: "Vote avec les loups et peut ajouter une victime supplementaire tant qu'aucun loup n'est mort.", revealDescription: "Tu votes comme les autres loups. Tant qu'aucun loup n'est mort, tu peux ajouter une victime supplementaire.", objective: "Eliminer le village avec la meute et profiter de ton pouvoir tant qu'aucun loup n'est tombe." },
  seer: { id: "seer", name: "Voyante", team: "village", unique: true, defaultCount: 1, setupDescription: "Observe secretement le role exact d'un joueur chaque nuit.", revealDescription: "Chaque nuit, tu peux regarder le role exact d'un joueur vivant.", objective: "Aider le village a trouver les loups sans te faire reperer." },
  witch: { id: "witch", name: "Sorciere", team: "village", unique: true, defaultCount: 1, setupDescription: "Dispose d'une potion de vie et d'une potion de mort, chacune utilisable une seule fois.", revealDescription: "Tu peux sauver la cible des loups une fois, et tuer un autre joueur une fois sur toute la partie.", objective: "Utiliser tes potions au bon moment pour faire pencher la partie du cote du village." },
  spy: { id: "spy", name: "Petite Fille", team: "village", unique: true, defaultCount: 1, setupDescription: "Observe discretement un message aleatoire provenant des loups sans voir son auteur.", revealDescription: "Pendant ton passage nocturne, tu peux lire un message aleatoire du fil des loups sans voir son auteur.", objective: "Recuperer des indices sur la strategie des loups sans attirer l'attention." },
  hunter: { id: "hunter", name: "Chasseur", team: "village", unique: true, defaultCount: 1, setupDescription: "Si tu meurs, tu elimines immediatement un dernier joueur.", revealDescription: "Si tu meurs, tu tires une derniere fois avant de quitter la partie.", objective: "Tomber au bon moment et emporter une cible utile avec toi." },
  judge: { id: "judge", name: "Juge", team: "village", unique: true, defaultCount: 1, setupDescription: "Peut annuler une elimination par vote une seule fois dans la partie.", revealDescription: "Apres le vote, tu peux une seule fois annuler l'elimination avant qu'elle ne soit appliquee.", objective: "Casser le bon vote au moment decisif pour proteger le village." },
  cupid: { id: "cupid", name: "Cupidon", team: "village", unique: true, defaultCount: 1, setupDescription: "Au debut de la partie, lie deux joueurs qui deviennent amoureux.", revealDescription: "Tu agis une seule fois apres la distribution des roles pour choisir deux amoureux.", objective: "Creer un lien capable de survivre jusqu'a la fin de la partie." },
  villager: { id: "villager", name: "Villageois", team: "village", unique: false, defaultCount: 1, setupDescription: "Aucun pouvoir special, mais ta voix compte au debat et au vote.", revealDescription: "Tu n'as pas de pouvoir nocturne. Ton arme, c'est le debat et le vote.", objective: "Aider le village a demasquer tous les loups." },
  angel: { id: "angel", name: "Ange", team: "village", unique: true, defaultCount: 1, setupDescription: "Gagne immediatement s'il est elimine lors du tout premier vote de jour.", revealDescription: "Si tu es elimine au premier vote de jour, tu gagnes seul. Sinon tu rejoins le camp du village.", objective: "Te faire eliminer au premier vote, ou ensuite jouer comme un villageois." },
  jester: { id: "jester", name: "Bouffon", team: "solo", unique: true, defaultCount: 1, setupDescription: "Gagne immediatement s'il est elimine directement par le vote du village.", revealDescription: "Tu n'as pas de pouvoir actif. Ton objectif est de te faire eliminer par le vote du village.", objective: "Semer le doute et pousser le village a voter contre toi." },
  flute: { id: "flute", name: "Joueur de Flute", team: "solo", unique: true, defaultCount: 1, setupDescription: "Enchante deux joueurs chaque nuit et gagne si tous les autres survivants le sont.", revealDescription: "Chaque nuit, tu enchantes deux joueurs vivants. Si tous les autres survivants sont enchantes, tu gagnes.", objective: "Rester en vie et enchanter progressivement tous les autres survivants." },
  saboteur: { id: "saboteur", name: "Saboteur", team: "village", unique: true, defaultCount: 1, setupDescription: "Bloque le pouvoir nocturne d'un autre joueur vivant.", revealDescription: "Chaque nuit, tu choisis un joueur vivant a saboter. Son pouvoir de cette nuit ne fonctionne pas.", objective: "Couper les bons pouvoirs au bon moment sans te faire remarquer." },
  rolehunter: { id: "rolehunter", name: "Chasseur de role", team: "solo", unique: true, defaultCount: 1, setupDescription: "Recoit une cible secrete au debut et gagne des que cette cible meurt.", revealDescription: "Une cible secrete te sera attribuee au debut de la partie. Si elle meurt, tu gagnes immediatement.", objective: "Manipuler la table pour faire tomber ta cible, peu importe le moyen." },
};

const CAMP_THREAD_META = {
  village: { title: "Fil prive", description: "Messages visibles uniquement pendant ton passage autorise.", emptyText: "Aucun message prive pour l'instant.", placeholder: "Ecris un message discret...", submitLabel: "Envoyer le message" },
  wolves: { title: "Fil prive", description: "Messages visibles uniquement pendant ton passage autorise.", emptyText: "Aucun message prive pour l'instant.", placeholder: "Ecris un message discret...", submitLabel: "Envoyer le message" },
};

let idCounter = 0;

function createId(prefix = "id") {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

function shuffleArray(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[randomIndex]] = [copy[randomIndex], copy[index]];
  }
  return copy;
}

function sample(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function formatList(items) {
  if (!items.length) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} et ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} et ${items[items.length - 1]}`;
}

function pluralize(count, singular, plural = `${singular}s`) {
  return count > 1 ? plural : singular;
}

function sanitizePlayerName(name) {
  return String(name || "").replace(/[&<>]/g, "").replace(/\s+/g, " ").trim();
}

function sanitizeCampMessage(content) {
  return String(content || "").replace(/\s+/g, " ").trim();
}

function createEmptyRoleConfig() {
  return ROLE_ORDER.reduce((config, roleId) => {
    config[roleId] = 0;
    return config;
  }, {});
}

function createEmptyCampMessages() {
  return { village: [], wolves: [] };
}

function buildRoleListFromConfig(roleConfig) {
  return ROLE_ORDER.flatMap((roleId) => Array.from({ length: roleConfig[roleId] }, () => roleId));
}

function sumRoleConfig(roleConfig) {
  return Object.values(roleConfig).reduce((sum, count) => sum + count, 0);
}

function getSuggestedComposition(playerCount) {
  const config = createEmptyRoleConfig();
  if (playerCount < MIN_PLAYERS) return config;
  config.werewolf = playerCount >= 11 ? 3 : playerCount >= 7 ? 2 : 1;
  if (playerCount >= 5) config.seer = 1;
  if (playerCount >= 5) config.witch = 1;
  if (playerCount >= 6) config.hunter = 1;
  if (playerCount >= 7) config.angel = 1;
  if (playerCount >= 8) config.flute = 1;
  if (playerCount >= 9) config.saboteur = 1;
  config.villager = Math.max(0, playerCount - sumRoleConfig(config));
  return config;
}

function getRoleTeam(roleId) {
  return ROLE_DEFINITIONS[roleId]?.team || null;
}

function isWolfRole(roleId) {
  return getRoleTeam(roleId) === "loups";
}

function validateSetup(players, roleConfig) {
  const errors = [];
  const playerCount = players.length;
  const totalRoles = sumRoleConfig(roleConfig);
  const totalWolfRoles = ROLE_ORDER.filter((roleId) => isWolfRole(roleId)).reduce((sum, roleId) => sum + roleConfig[roleId], 0);
  if (playerCount < MIN_PLAYERS) errors.push(`Ajoute au moins ${MIN_PLAYERS} joueurs pour lancer une partie.`);
  if (totalWolfRoles < 1) errors.push("Il faut au moins 1 role du camp des Loups-Garous dans la composition.");
  if (totalRoles > playerCount) errors.push("Il y a plus de roles que de joueurs.");
  if (totalRoles < playerCount) errors.push("La somme des roles doit correspondre exactement au nombre de joueurs.");
  ROLE_ORDER.forEach((roleId) => {
    const role = ROLE_DEFINITIONS[roleId];
    if (role.unique && roleConfig[roleId] > 1) errors.push(`${role.name} ne peut etre present qu'une seule fois.`);
  });
  return { valid: errors.length === 0, errors, playerCount, totalRoles };
}

function assignRoleHunterTargets(players) {
  const candidates = players.map((player) => player.id);
  players.filter((player) => player.role === "rolehunter").forEach((player) => {
    const possibleTargets = candidates.filter((targetId) => targetId !== player.id);
    player.roleHunterTargetId = possibleTargets.length ? sample(possibleTargets) : null;
  });
}

function createGameFromSetup(players, roleConfig) {
  const rolePool = shuffleArray(buildRoleListFromConfig(roleConfig));
  const gamePlayers = players.map((player, index) => ({
    id: player.id,
    name: player.name,
    role: rolePool[index],
    alive: true,
    enchanted: false,
    hunterShotUsed: false,
    roleHunterTargetId: null,
    deathTurn: null,
  }));
  assignRoleHunterTargets(gamePlayers);
  return {
    players: gamePlayers,
    roleConfig: { ...roleConfig },
    campMessages: createEmptyCampMessages(),
    campMessageOrder: 0,
    sentCampMessages: {},
    cupidUsed: false,
    judgePowerUsed: false,
    hasDeadWolf: false,
    lovers: [],
    revealOrder: gamePlayers.map((player) => player.id),
    revealIndex: 0,
    nightNumber: 0,
    dayVoteCount: 0,
    angelCanWin: true,
    witchState: { healUsed: false, killUsed: false },
    night: null,
    vote: null,
    judge: null,
    hunter: null,
    history: [],
    summary: null,
    winner: null,
    postSummary: null,
    scene: "reveal-pass",
  };
}

function getPlayer(game, playerId) {
  return game.players.find((player) => player.id === playerId) || null;
}

function getLivingPlayers(game) {
  return game.players.filter((player) => player.alive);
}

function getDeadPlayers(game) {
  return game.players.filter((player) => !player.alive);
}

function findAliveRolePlayer(game, roleId) {
  return game.players.find((player) => player.alive && player.role === roleId) || null;
}

function getRoleHunterTarget(game, player) {
  return player?.roleHunterTargetId ? getPlayer(game, player.roleHunterTargetId) : null;
}

function getPlayerCamp(player) {
  if (!player) return null;
  return isWolfRole(player.role) ? "wolves" : "village";
}

function canPlayerUseCupidAction(game, player) {
  return Boolean(player && player.alive && player.role === "cupid" && game.nightNumber === 1 && !game.cupidUsed);
}

function canBigBadWolfUseExtraKill(game, player) {
  return Boolean(player && player.role === "bigbadwolf" && player.alive && !game.hasDeadWolf);
}

function buildWolfNightTurnOrder(game, roleIds = ["werewolf"]) {
  return shuffleArray(
    getLivingPlayers(game)
      .filter((player) => roleIds.includes(player.role))
      .map((player) => player.id)
  );
}

function buildNightTurnOrder(game) {
  const livingPlayers = getLivingPlayers(game);
  const turns = [];

  function addRoleTurn(roleId, condition = () => true) {
    livingPlayers
      .filter((player) => player.role === roleId && condition(player))
      .forEach((player) => {
        turns.push(player.id);
      });
  }

  // The multiplayer night now follows a stable role order.
  addRoleTurn("saboteur");
  addRoleTurn("cupid", (player) => canPlayerUseCupidAction(game, player));
  // rolehunter exists in the codebase but has no active night turn.
  addRoleTurn("flute");
  addRoleTurn("seer");
  turns.push(...buildWolfNightTurnOrder(game, ["werewolf"]));
  turns.push(...buildWolfNightTurnOrder(game, ["bigbadwolf"]));
  // The Petite Fille is still modeled as an active secret turn in this project.
  addRoleTurn("spy");
  addRoleTurn("witch", () => !game.witchState.healUsed || !game.witchState.killUsed);

  return turns;
}

function getPlayerLoverId(game, playerId) {
  if (game.lovers.length !== 2) return null;
  if (game.lovers[0] === playerId) return game.lovers[1];
  if (game.lovers[1] === playerId) return game.lovers[0];
  return null;
}

function getPlayerLover(game, playerId) {
  const loverId = getPlayerLoverId(game, playerId);
  return loverId ? getPlayer(game, loverId) : null;
}

function getCurrentRevealPlayer(game) {
  return getPlayer(game, game.revealOrder[game.revealIndex]);
}

function getCurrentNightPlayer(game) {
  if (!game.night) return null;
  return getPlayer(game, game.night.order[game.night.turnIndex]);
}

function getCurrentVotePlayer(game) {
  if (!game.vote) return null;
  return getPlayer(game, game.vote.order[game.vote.turnIndex]);
}

function getCurrentJudge(game) {
  if (!game.judge) return null;
  return getPlayer(game, game.judge.judgeId);
}

function getCurrentHunter(game) {
  if (!game.hunter) return null;
  return getPlayer(game, game.hunter.hunterId);
}

function canJudgeReviewVote(game, eliminatedId) {
  const judge = findAliveRolePlayer(game, "judge");
  return Boolean(judge && eliminatedId && !game.judgePowerUsed);
}

function isPlayerSabotaged(game, playerId) {
  return Boolean(game.night && game.night.sabotageTargetId === playerId);
}

function computeWolfVictimFromVotes(game) {
  const counts = {};
  Object.values(game.night.wolfVotes).filter(Boolean).forEach((targetId) => {
    counts[targetId] = (counts[targetId] || 0) + 1;
  });
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  const maxVotes = Math.max(...entries.map(([, count]) => count));
  const leaders = entries.filter(([, count]) => count === maxVotes).map(([targetId]) => targetId);
  return leaders.length === 1 ? leaders[0] : sample(leaders);
}

function getNightVictimFromWolves(game) {
  if (!game.night) return null;
  return game.night.wolfVictimId || computeWolfVictimFromVotes(game);
}

function addHistory(game, title, text) {
  game.history.unshift({ id: createId("history"), title, text });
  game.history = game.history.slice(0, 6);
}

function appendLoverDeathText(baseText, deaths, primaryId) {
  const collateralDeaths = deaths.filter((player) => player.id !== primaryId);
  if (!collateralDeaths.length) return baseText;
  const names = formatList(collateralDeaths.map((player) => player.name));
  return `${baseText} ${names} ${collateralDeaths.length > 1 ? "meurent" : "meurt"} aussi de chagrin.`;
}

function buildFinalPlayers(game) {
  return game.players.map((player) => {
    const lover = getPlayerLover(game, player.id);
    const roleHunterTarget = getRoleHunterTarget(game, player);
    return {
      id: player.id,
      name: player.name,
      roleName: ROLE_DEFINITIONS[player.role].name,
      alive: player.alive,
      enchanted: player.enchanted,
      loverName: lover ? lover.name : null,
      roleHunterTargetName: roleHunterTarget ? roleHunterTarget.name : null,
    };
  });
}

function buildPublicSnapshot(game) {
  return {
    nightNumber: game.nightNumber,
    livingPlayers: getLivingPlayers(game).map((player) => player.name),
    deadPlayers: getDeadPlayers(game).map((player) => player.name),
    history: game.history.map((item) => ({ id: item.id, title: item.title, text: item.text })),
  };
}

window.LoupGarouData = { MIN_PLAYERS, MAX_CAMP_MESSAGE_LENGTH, NIGHT_WOLF_PHASE_ID, NIGHT_PASSIVE_PHASE_ID, ROLE_ORDER, ROLE_DEFINITIONS, CAMP_THREAD_META, createId, shuffleArray, sample, formatList, pluralize, sanitizePlayerName, sanitizeCampMessage, createEmptyRoleConfig, getSuggestedComposition, getRoleTeam, isWolfRole, validateSetup, createGameFromSetup, getPlayer, getLivingPlayers, getDeadPlayers, findAliveRolePlayer, getRoleHunterTarget, getPlayerCamp, canPlayerUseCupidAction, canBigBadWolfUseExtraKill, buildWolfNightTurnOrder, buildNightTurnOrder, getPlayerLover, getCurrentRevealPlayer, getCurrentNightPlayer, getCurrentVotePlayer, getCurrentJudge, getCurrentHunter, canJudgeReviewVote, isPlayerSabotaged, computeWolfVictimFromVotes, getNightVictimFromWolves, addHistory, appendLoverDeathText, buildFinalPlayers, buildPublicSnapshot };
})();
