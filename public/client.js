/* ---------- Connection & session ---------- */

const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RED_SUITS = ['H', 'D'];

let ws = null;
let wsOpen = false;
let myId = null;
let latestState = null;
let landingMode = null; // null | 'create' | 'join'
let swapArmed = false;
let reconnectDelay = 1000;
let reconnectTimer = null;

// sessionStorage (not localStorage) so each browser tab is its own player —
// with localStorage a second tab would silently rejoin as the first tab's player.
// Survives reloads; a fully closed tab means rejoining by room code.
function loadSession() {
  try { return JSON.parse(sessionStorage.getItem('dutchSession') || 'null'); }
  catch (e) { return null; }
}
function saveSession(sess) { sessionStorage.setItem('dutchSession', JSON.stringify(sess)); }
function clearSession() { sessionStorage.removeItem('dutchSession'); }

// Durable identity for the friend system — localStorage on purpose (unlike the
// per-tab game session): all tabs in this browser are the same person.
let friendsState = null; // {friends, incoming, outgoing} pushed by the server
let friendsPanelOpen = false;

let tutorialOpen = false;
let tutorialIndex = 0;
let autoTutorialDone = false;
let langAsked = false;

let authTab = 'login'; // 'login' | 'signup' | 'recover'
let leaderboardOpen = false;
let leaderboardData = null;
let lbTab = 'all';            // leaderboard tab: 'all' (all-time) or 'week'
let lockerOpen = false;
let chatOpen = false;
let chatLog = [];
let chatUnread = 0;
let lastRankedUpdate = null;  // {rating, delta, won} for the most recent ranked round, shown on reveal
let publicRooms = [];         // joinable casual lobbies, shown on the landing
let liveActivity = { playing: 0, games: 0 };  // global activity for the landing chip
let publicRoomsTimer = null;

// Briefly reveal which card a player just swapped in from the discard pile.
let recentSwap = null;
let lastSwapSeq = 0;
let swapInitialized = false;

// Matching (drop a grid card of the discard top's rank) + the turn-start buffer.
let recentWrong = null;    // {playerId, cellIndex, card} — flashes a failed match
let lastMatchSeq = 0;
let matchInitialized = false;
let lastFlipSeq = 0;
let flipInitialized = false;
let prevMyTurn = false;
let titleFlash = null;
// Power highlights (Jack swap / Queen peek / Ace gift) — which cells were affected.
let recentJack = null, recentQueen = null, recentAce = null;
let lastJackSeq = 0, lastQueenSeq = 0, lastAceSeq = 0;
let powersInitialized = false;
let dealtSeq = 0;
let bufferUntil = 0;       // ms timestamp until which the current player can't flip/swap
let matchPauseUntil = 0;   // ms timestamp until which play is paused for a matcher
let uiTicker = null;       // re-renders while a buffer / match countdown is running
let discardPulse = false;  // brief pulse on the discard pile when a match lands

function loadProfile() {
  try { return JSON.parse(localStorage.getItem('dutchProfile') || 'null'); }
  catch (e) { return null; }
}
function saveProfile(p) { localStorage.setItem('dutchProfile', JSON.stringify(p)); }
function clearProfile() { localStorage.removeItem('dutchProfile'); friendsState = null; applyTableFelt('classic'); }

function loadLastName() { try { return localStorage.getItem('dutchLastName') || ''; } catch (e) { return ''; } }
function saveLastName(n) { try { localStorage.setItem('dutchLastName', n); } catch (e) {} }

/* ---------- Internationalization ---------- */
const LANGS = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'zh', name: '中文' },
];
const TRANSLATIONS = {
  en: {
    tagline: 'Lowest score wins. Play from anywhere.',
    akaLine: 'Also known as Cambio · Cabo · Golf · Pablo',
    createTitle: 'Create a Game', createSub: 'Start a new table and invite others with a code.',
    joinTitle: 'Join a Game', joinSub: 'Enter the code someone shared with you.',
    yourName: 'Your name', createGame: 'Create Game', joinGame: 'Join Game', codePlaceholder: 'CODE',
    flip: 'Flip from Deck', swap: 'Swap with Discard', match: 'Match', endTurn: 'End Turn',
    callDutch: 'Call Dutch', playAgain: 'Play Again', newMatch: 'New match', startGame: 'Start Game', leave: 'Leave',
    leaveRoom: 'Leave room', friends: 'Friends', chat: 'Chat', chatEmpty: 'No messages yet. Say hi!',
    chatPlaceholder: 'Message…', send: 'Send', howToPlay: 'How to play', yourTurn: 'Your turn',
    chooseLanguage: 'Choose your language', language: 'Language',
    // toasts
    enterName: 'Enter your name first.', enterCode: 'Enter a room code.',
    roomCodeCopied: 'Room code copied!', inviteLinkCopied: 'Invite link copied!',
    recoveryCopied: 'Recovery code copied!', playingGuest: 'Playing as guest. Create or join a game below.',
    enterUserPass: 'Enter a username and password.', emailSaved: 'Email saved.',
    youWon: 'You won! ({n} wins)', gameRecorded: 'Game recorded ({n} played)',
    // lobby
    roomShare: 'Room code to share', tapCopy: 'Tap the code to copy', copyInvite: 'Copy invite link',
    copyLink: 'Copy link', inviteMsg: 'Join my Dutch game. Lowest score wins!',
    addBotTitle: 'Add a bot', houseRules: 'House rules', cardsEach: 'Cards each', matchWindowLbl: 'Match window',
    mode_classic: 'Classic', mode_blitz: 'Blitz', mode_powers: 'Full Powers', mode_marathon: 'Marathon',
    modeTipClassic: 'Standard rules: 4 cards, basic powers', modeTipBlitz: 'Fast: 15s turns, quick match window', modeTipPowers: 'All card powers active', modeTipMarathon: '6 cards, full powers, relaxed pace',
    matchingLbl: 'Matching', turnLimitLbl: 'Turn limit', optOff: 'off', optOn: 'on',
    needTwo: 'Need at least 2 players to start.', readyPlayers: 'Ready with {n} players',
    waitingHost: 'Waiting for the host to start the game…', hostTag: 'host', youTag: 'you', removeBot: 'Remove bot',
    rulesSummary: '{cards} cards · {win}s match window · matching {matching} · {limit}',
    turnLimitVal: '{n}s turn limit', noTurnLimit: 'no turn limit',
    diffEasy: 'Easy', diffMedium: 'Medium', diffMed: 'Med', diffHard: 'Hard', diffImpossible: 'Impossible',
    // peek
    choosePeek: 'Choose the peek count', isChoosing: '{name} is choosing',
    peekSub: 'Everyone will privately look at this many of their own {n} cards before play begins.',
    hangTight: 'Hang tight…', donePeeking: 'Done peeking',
    // table
    drawLbl: 'Draw', discardLbl: 'Discard', yourHand: 'Your Hand', yourHandDutch: 'Your hand (you called Dutch)',
    roomTag: 'Room {code}',
    // banners
    matchingPick: 'Matching: pick a card', playPaused: 'Play is paused',
    xMatching: '{name} is matching', playPausedE: 'Play is paused…',
    yourTurnPeek: 'Your turn to peek', lookAtCards: 'Look at {n} of your own cards ({done}/{n} done)',
    xPeeking: '{name} is peeking at their cards', everyoneHang: 'Everyone else, hang tight…',
    xTurn: "{name}'s turn", finalRound: 'Final round! {name} called Dutch. {n} turn(s) left',
    jackSecondMsg: 'Jack: pick the second card', jackFirstMsg: 'Jack: pick the first card to swap',
    jackResolving: 'Resolving a Jack…', queenPickMsg: 'Queen: pick any card to peek at', queenResolving: 'Resolving a Queen…',
    aceChooseMsg: 'Ace: choose who receives a face-down card', aceResolving: 'Resolving an Ace…',
    endOrDutch: 'End your turn or call Dutch', xFinishing: '{name} is finishing their turn…',
    // action bar
    waitingForX: 'Waiting for {name}…', matchPrompt: 'Matching! Tap one of your cards of the same rank as the discard ({card}). Wrong = penalty card.',
    cancel: 'Cancel', xMatchingPaused: '{name} is matching. Play paused',
    clickOwnCard: 'Click one of your own cards above.', youCanAct: 'You can act in {n}s. Anyone can match the discard now.',
    jackClickSecond: 'Click the second card to swap with.', jackClickAny: 'Click any card on the table to start the blind swap.',
    queenClickAny: 'Click any card on the table to peek at it.',
    // opponent tags
    tagLeft: 'LEFT', tagTurn: 'TURN', tagOffline: 'OFFLINE',
    // reveal
    roundOver: 'Round Over', allRevealed: 'All cards revealed', winner: 'WINNER', ptsUnit: 'pts',
    shareResult: 'Share result', shareWin: 'Share your win', shareSaved: 'Image saved & link copied!', shareNoResult: 'No result to share.',
    shareWonText: 'I won at Dutch with {total} points! Lowest score wins. Play free:', sharePlayText: 'I’m playing Dutch, the card game where the lowest score wins:',
    waitingNewRound: 'Waiting for the host to start a new round…', matchStandings: 'Match standings · {n} rounds',
    // reveal modal
    yourPeek: 'Your Peek', queensPeek: "Queen's Peek", gotIt: 'Got it',
    // fab tooltips
    soundTip: 'Sound', leaderboardTip: 'Leaderboard',
    // auth
    login: 'Log in', signup: 'Sign up',
    recoverIntro: 'Enter your username and recovery code to get back in and set a new password.',
    phUsername: 'username', phRecoveryCode: 'recovery code', phNewPw: 'new password (min 6)', resetLogin: 'Reset & log in',
    orEmailReset: 'Or email me a reset link', phUserOrEmail: 'username or email', backToLogin: '← Back to log in',
    signupIntro: 'Create an account so friends can find you and you can log in from any device.',
    loginIntro: 'Log in to see your friends and invites.', phUsernameRules: 'username (3–16 letters/numbers)',
    phPassword: 'password (min 6)', phEmailOpt: 'email (optional, for password resets)',
    createAccount: 'Create account', forgotPw: 'Forgot password?', playGuest: 'Play as guest →',
    // recovery modal
    saveRecovery: 'Save your recovery code',
    recoveryExplain: "There's no email reset. If you ever forget your password, this code is the only way back into your account. Keep it somewhere safe.",
    copy: 'Copy', savedIt: "I've saved it",
    // friends panel
    signedInAs: 'Signed in as', logout: 'Log out', phAddEmail: 'add email for password resets', save: 'Save',
    phAddFriend: 'Add friend by username', add: 'Add', requests: 'Requests', accept: 'Accept',
    sentWaiting: 'Sent, waiting', friendsCount: 'Friends ({n})', noFriends: 'No friends yet. Add someone by their username.',
    invite: 'Invite', onlineInvite: 'Online friends can be invited straight into your lobby.',
    cancelRequest: 'Cancel request', unfriend: 'Unfriend', joinBtn: 'Join', invitedYou: '{name} invited you to game',
    // leaderboard
    leaderboardTitle: 'Leaderboard', loading: 'Loading…', yourStats: 'Your stats', statWins: 'wins', statGames: 'games',
    statBestRound: 'best round', statAccuracy: 'accuracy', statRank: 'rank',
    accuracyExplain: 'Accuracy = share of your draw/swap decisions that were the best move given what you knew at the time.',
    loginForLb: 'Log in from the Friends menu to have your games counted on the leaderboard.', topPlayers: 'Top players',
    lbPlayer: 'Player', lbWins: 'Wins', lbAcc: 'Acc', noGames: 'No games played yet. Be the first!',
    ranked1v1: 'Ranked 1v1', rankedNeedLogin: 'Log in to play ranked. Open the Friends menu.',
    rankedTag: 'Ranked 1v1', rankedRules: 'Standard rules · Glicko-rated',
    rankedWaitOpp: 'Share the code. Waiting for an opponent to join…',
    ratingCol: 'Rating', recordCol: 'W–L', statRating: 'rating', statRanked: 'ranked', unranked: 'unranked',
    lbAllTime: 'All-time', lbThisWeek: 'This week', winsCol: 'Wins', gamesCol: 'Games', noGamesWeek: 'No games this week yet. Play one!',
    lbWeekYou: 'You: #{rank} · {w} wins in {g} games this week', lbWeekUnranked: 'Win a game to join this week’s board.',
    ratingToast: 'Ranked rating: {rating} ({delta})',
    authCta: 'Log in / Sign up', authCtaSub: 'Save your stats, add friends & play ranked.',
    powerYours: 'Matched power: your move!', powerOther: '{name} is using a matched power…',
    recentGames: 'Recent games', noHistory: 'No games yet. Play a round!',
    liveGames: 'Live games: tap to join',
    finalMatch: 'Last chance to match!', finalMatchSub: 'Revealing scores…',
    histShed: 'Cards shed (matches)', histPowers: 'Powers used',
    tierBronze: 'Bronze', tierSilver: 'Silver', tierGold: 'Gold', tierPlatinum: 'Platinum', tierDiamond: 'Diamond', tierMaster: 'Master',
    achievementsLabel: 'Achievements', achUnlocked: 'Achievement unlocked',
    ach_first_win: 'First Win', ach_red_king: 'Red King', ach_perfect_round: 'Flawless Round', ach_shed3: 'Card Shark', ach_power3: 'Power Player', ach_low_score: 'Featherweight', ach_dutch_win: 'Called It', ach_ranked_win: 'Ranked Victory', ach_veteran: 'Veteran', ach_invite_1: 'Recruiter', ach_invite_5: 'Ambassador', ach_invite_10: 'Evangelist', ach_streak_3: 'On Fire', ach_streak_7: 'Unstoppable', ach_streak_30: 'Dedicated',
    achd_first_win: 'Win your first round', achd_red_king: 'Hold a red King (it scores 0)', achd_perfect_round: 'Make every draw/swap the best move in a round', achd_shed3: 'Shed 3+ cards in one round', achd_power3: 'Trigger 3+ card powers in one round', achd_low_score: 'Win a round with 3 points or fewer', achd_dutch_win: 'Call Dutch and win the round', achd_ranked_win: 'Win a ranked 1v1 game', achd_veteran: 'Play 25 games', achd_invite_1: 'Invite a friend who signs up', achd_invite_5: 'Get 5 friends to sign up', achd_invite_10: 'Get 10 friends to sign up', achd_streak_3: 'Play 3 days in a row', achd_streak_7: 'Play 7 days in a row', achd_streak_30: 'Play 30 days in a row',
    liveNow: '{p} online · {g} live games',
    inviteFriends: 'Invite friends', inviteCopied: 'Invite link copied!', inviteNeedLogin: 'Log in to get your invite link.', statInvited: 'invited',
    shareText: 'Play Dutch with me. Lowest score wins!', referralJoined: 'A friend joined with your invite! ({n} total)',
    cardBacksLabel: 'Card backs', cardBacksHint: 'Unlock designs as you play. Everyone at the table sees the back you equip.',
    backEquip: 'Equip', backEquippedTag: 'Equipped', backEquipped: '{name} equipped',
    back_classic: 'Classic', back_crimson: 'Crimson', back_emerald: 'Emerald', back_amber: 'Amber', back_royal: 'Royal', back_noir: 'Noir',
    backReqDefault: 'Always yours', backReqCrimson: 'Win a game', backReqEmerald: 'Play 10 games',
    backReqAmber: 'Invite a friend', backReqRoyal: 'Earn 5 achievements', backReqNoir: 'Reach Platinum (1700)',
    back_ocean: 'Ocean', back_rose: 'Rose', back_sunset: 'Sunset', back_frost: 'Frost', back_orchid: 'Orchid', back_aurora: 'Aurora',
    backReqOcean: 'Play 25 games', backReqRose: 'Win 5 games', backReqSunset: 'Win 25 games',
    backReqFrost: 'Invite 3 friends', backReqOrchid: 'Earn 10 achievements', backReqAurora: 'Reach Master (2000)',
    back_welcome: 'Welcome', backReqWelcome: "Join via a friend's invite", ach_welcomed: 'Welcomed', achd_welcomed: "Join through a friend's invite link",
    welcomeRewardMsg: 'Welcome! You unlocked the Welcome card back for joining through a friend.', refNudge: '{name} invited you. Sign up to unlock a bonus card back!',
    tableFeltsLabel: 'Table felt', tableFeltsHint: 'Set your table’s color, just for your own view.',
    felt_classic: 'Emerald', felt_midnight: 'Midnight', felt_slate: 'Slate', felt_crimson: 'Crimson', felt_royal: 'Royal', felt_sunrise: 'Sunrise',
    feltReqDefault: 'Always yours', feltReqMidnight: 'Play 5 games', feltReqSlate: 'Play 20 games',
    feltReqCrimson: 'Win 3 games', feltReqRoyal: 'Earn 3 achievements', feltReqSunrise: 'Reach Gold (1550)',
    lockerTip: 'Locker', lockerTitle: 'Locker', lockerBtn: 'Customize', lockerNeedLogin: 'Log in to unlock and equip cosmetics.',
    quickPlay: 'Quick Play', quickPlaySub: 'Instant game vs 3 bots', quickPlayer: 'Player',
    emblemsLabel: 'Emblems', emblemsHint: 'A badge shown on your avatar to everyone at the table.',
    em_default: 'Initial', em_clover: 'Clover', em_gift: 'Gift', em_star: 'Star', em_fox: 'Fox', em_joker: 'Joker', em_crown: 'Crown', em_dragon: 'Dragon',
    emReqDefault: 'Always yours', emReqClover: 'Play 3 games', emReqGift: 'Invite a friend', emReqStar: 'Win 3 games',
    emReqFox: 'Play 15 games', emReqJoker: 'Earn 5 achievements', emReqCrown: 'Reach Platinum (1700)', emReqDragon: 'Win 20 games',
    streakChip: '{n}-day streak', streakTip: 'Play a game every day to keep your streak alive.', streakToast: '{n}-day streak!',
    statStreak: 'day streak', statStreakBest: 'best {n}', viewProfile: 'View profile', noAchievements: 'No achievements yet.', closeBtn: 'Close',
    powerCards: 'Power cards', powBasic: 'basic', powFull: 'full',
    peekSelfMsg: '7/8: peek one of your own cards', peekOtherMsg: "9/10: peek an opponent's card",
    peekResolving: 'Resolving a peek…', opponentPeek: 'Card revealed',
    // tutorial
    tutStep: 'Step {n} of {total}', tutBack: 'Back', tutNext: 'Next', tutPlay: "Let's play", tutClose: 'Close',
    tutTitle1: 'Welcome to Dutch',
    tutBody1: 'Everyone gets a row of face-down cards. The goal is simple: have the <strong>lowest total score</strong> when someone calls “Dutch”. Low cards good, high cards bad, and memory matters.',
    tutTitle2: 'What cards are worth',
    tutBody2: 'Number cards are worth their face value. <strong>Ace = 1</strong>, <strong>Jack = 11</strong>, <strong>Queen = 12</strong>.<br/>The twist: a <strong>red King is 0</strong> (the best card in the game!), but a <strong>black King is 13</strong> (the worst).',
    tutTitle3: 'Peek at the start',
    tutBody3: 'Before play begins, one player picks a number (0–4). Everyone then <strong>secretly looks at that many of their own cards</strong>. Try to remember what and where they are!',
    tutTitle4: 'On your turn',
    tutBody4: 'Do <strong>one</strong> of two things:<br/>• <strong>Swap</strong> the face-up discard card into your row. Replace a high card with this lower one to cut your score.<br/>• <strong>Flip</strong> the top of the draw pile onto the discard, mainly to trigger a power card.<br/>Then end your turn.',
    tutTitle5: 'Power cards',
    tutBody5: 'When a <strong>J</strong>, <strong>Q</strong>, or <strong>A</strong> lands face-up (you flipped it, or discarded it from your row) its power fires:<br/>• <strong>Jack</strong>: blind-swap any two cards on the table.<br/>• <strong>Queen</strong>: secretly peek at any one card.<br/>• <strong>Ace</strong>: give a face-down card to any player (raising their score).',
    tutTitle6: 'Matching',
    tutBody6: "If you know one of your face-down cards has the <strong>same rank</strong> as the discard-pile card (e.g. any two 7s, or two Kings), tap <strong>Match</strong> and pick it to drop it. Now you have one fewer card. You can do this <strong>even when it isn't your turn</strong>! But guess wrong and you draw a <strong>penalty card</strong>. When a turn begins, the player waits a couple seconds first, so everyone gets a chance to match.",
    tutTitle7: 'Calling “Dutch”',
    tutBody7: "Think you have the lowest total? Take your turn, then <strong>call Dutch</strong>. Everyone else gets <strong>one final turn</strong>, then all cards flip up and scores are revealed. Lowest wins, so call it when you're confident!",
    tutTitle8: "You're ready!",
    tutBody8: '<strong>Create a game</strong> and share the code with friends, <strong>add bots</strong> to practice against, or open the Friends menu to claim a username and add friends. Have fun!',
    tutTagBest: '0, best!', tutTag1: '1', tutTagWorst: '13, worst', tutTagSwap: 'swap', tutTagPeek: 'peek',
    tutTagGive: 'give', tutTagDiscard: 'discard', tutTagYourCard: 'your card',
  },
  es: {
    tagline: 'Gana quien tenga menos puntos. Juega desde cualquier lugar.',
    akaLine: 'También conocido como Cambio · Cabo · Golf · Pablo',
    createTitle: 'Crear partida', createSub: 'Crea una mesa nueva e invita con un código.',
    joinTitle: 'Unirse a una partida', joinSub: 'Introduce el código que te compartieron.',
    yourName: 'Tu nombre', createGame: 'Crear partida', joinGame: 'Unirse', codePlaceholder: 'CÓDIGO',
    flip: 'Robar del mazo', swap: 'Cambiar con el descarte', match: 'Emparejar', endTurn: 'Terminar turno',
    callDutch: 'Cantar Dutch', playAgain: 'Jugar de nuevo', newMatch: 'Nueva partida', startGame: 'Empezar', leave: 'Salir',
    leaveRoom: 'Salir de la sala', friends: 'Amigos', chat: 'Chat', chatEmpty: 'Aún no hay mensajes. ¡Saluda!',
    chatPlaceholder: 'Mensaje…', send: 'Enviar', howToPlay: 'Cómo jugar', yourTurn: 'Tu turno',
    chooseLanguage: 'Elige tu idioma', language: 'Idioma',
    enterName: 'Primero escribe tu nombre.', enterCode: 'Introduce un código de sala.',
    roomCodeCopied: '¡Código copiado!', inviteLinkCopied: '¡Enlace de invitación copiado!',
    recoveryCopied: '¡Código de recuperación copiado!', playingGuest: 'Jugando como invitado — crea o únete a una partida abajo.',
    enterUserPass: 'Introduce un usuario y contraseña.', emailSaved: 'Correo guardado.',
    youWon: '¡Ganaste! ({n} victorias)', gameRecorded: 'Partida registrada ({n} jugadas)',
    roomShare: 'Código de sala — compártelo', tapCopy: 'Toca el código para copiar', copyInvite: 'Copiar enlace de invitación',
    copyLink: 'Copiar enlace', inviteMsg: '¡Únete a mi partida de Dutch — gana el que menos puntos tenga!',
    addBotTitle: 'Añadir un bot', houseRules: 'Reglas de la casa', cardsEach: 'Cartas cada uno', matchWindowLbl: 'Ventana de emparejado',
    mode_classic: 'Clásico', mode_blitz: 'Blitz', mode_powers: 'Poderes', mode_marathon: 'Maratón',
    modeTipClassic: 'Reglas estándar — 4 cartas, poderes básicos', modeTipBlitz: 'Rápido: turnos de 15s, ventana corta', modeTipPowers: 'Todos los poderes activos', modeTipMarathon: '6 cartas, poderes completos, ritmo relajado',
    matchingLbl: 'Emparejado', turnLimitLbl: 'Límite de turno', optOff: 'no', optOn: 'sí',
    needTwo: 'Se necesitan al menos 2 jugadores.', readyPlayers: 'Listos — {n} jugadores',
    waitingHost: 'Esperando a que el anfitrión empiece…', hostTag: 'anfitrión', youTag: 'tú', removeBot: 'Quitar bot',
    rulesSummary: '{cards} cartas · ventana de {win}s · emparejado {matching} · {limit}',
    turnLimitVal: 'límite de {n}s por turno', noTurnLimit: 'sin límite de turno',
    diffEasy: 'Fácil', diffMedium: 'Media', diffMed: 'Med', diffHard: 'Difícil', diffImpossible: 'Imposible',
    choosePeek: 'Elige cuántas cartas mirar', isChoosing: '{name} está eligiendo',
    peekSub: 'Cada jugador mirará en privado esta cantidad de sus propias {n} cartas antes de empezar.',
    hangTight: 'Un momento…', donePeeking: 'Listo',
    drawLbl: 'Mazo', discardLbl: 'Descarte', yourHand: 'Tu mano', yourHandDutch: 'Tu mano — cantaste Dutch',
    roomTag: 'Sala {code}',
    matchingPick: 'Emparejando — elige una carta', playPaused: 'Juego en pausa',
    xMatching: '{name} está emparejando', playPausedE: 'Juego en pausa…',
    yourTurnPeek: 'Tu turno de mirar', lookAtCards: 'Mira {n} de tus cartas ({done}/{n} hechas)',
    xPeeking: '{name} está mirando sus cartas', everyoneHang: 'Los demás, un momento…',
    xTurn: 'Turno de {name}', finalRound: '¡Ronda final! {name} cantó Dutch — quedan {n} turno(s)',
    jackSecondMsg: 'Jota: elige la segunda carta', jackFirstMsg: 'Jota: elige la primera carta a cambiar',
    jackResolving: 'Resolviendo una Jota…', queenPickMsg: 'Reina: elige cualquier carta para mirar', queenResolving: 'Resolviendo una Reina…',
    aceChooseMsg: 'As: elige quién recibe una carta boca abajo', aceResolving: 'Resolviendo un As…',
    endOrDutch: 'Termina tu turno — o canta Dutch', xFinishing: '{name} está terminando su turno…',
    waitingForX: 'Esperando a {name}…', matchPrompt: '¡Empareja! Toca una de tus cartas del mismo valor que el descarte ({card}). Si fallas = carta de penalización.',
    cancel: 'Cancelar', xMatchingPaused: '{name} está emparejando — juego en pausa',
    clickOwnCard: 'Toca una de tus propias cartas arriba.', youCanAct: 'Podrás actuar en {n}s — cualquiera puede emparejar el descarte ahora.',
    jackClickSecond: 'Toca la segunda carta para el cambio.', jackClickAny: 'Toca cualquier carta de la mesa para el cambio a ciegas.',
    queenClickAny: 'Toca cualquier carta de la mesa para mirarla.',
    tagLeft: 'SE FUE', tagTurn: 'TURNO', tagOffline: 'DESCONECTADO',
    roundOver: 'Fin de la ronda', allRevealed: 'Cartas reveladas', winner: 'GANADOR', ptsUnit: 'pts',
    shareResult: 'Compartir', shareWin: 'Comparte tu victoria', shareSaved: '¡Imagen guardada y enlace copiado!', shareNoResult: 'No hay resultado para compartir.',
    shareWonText: '¡Gané en Dutch con {total} puntos! Gana quien menos suma — juega gratis:', sharePlayText: 'Estoy jugando a Dutch — el juego de cartas donde gana la puntuación más baja:',
    waitingNewRound: 'Esperando a que el anfitrión empiece otra ronda…', matchStandings: 'Clasificación · {n} rondas',
    yourPeek: 'Tu vistazo', queensPeek: 'Vistazo de la Reina', gotIt: 'Entendido',
    soundTip: 'Sonido', leaderboardTip: 'Clasificación',
    login: 'Entrar', signup: 'Registrarse',
    recoverIntro: 'Introduce tu usuario y código de recuperación para volver y crear una nueva contraseña.',
    phUsername: 'usuario', phRecoveryCode: 'código de recuperación', phNewPw: 'nueva contraseña (mín. 6)', resetLogin: 'Restablecer y entrar',
    orEmailReset: 'O envíame un enlace por correo', phUserOrEmail: 'usuario o correo', backToLogin: '← Volver a entrar',
    signupIntro: 'Crea una cuenta para que tus amigos te encuentren y puedas entrar desde cualquier dispositivo.',
    loginIntro: 'Entra para ver tus amigos e invitaciones.', phUsernameRules: 'usuario (3–16 letras/números)',
    phPassword: 'contraseña (mín. 6)', phEmailOpt: 'correo (opcional — para restablecer contraseña)',
    createAccount: 'Crear cuenta', forgotPw: '¿Olvidaste tu contraseña?', playGuest: 'Jugar como invitado →',
    saveRecovery: 'Guarda tu código de recuperación',
    recoveryExplain: 'No hay restablecimiento por correo. Si olvidas tu contraseña, este código es la única forma de recuperar tu cuenta. Guárdalo en un lugar seguro.',
    copy: 'Copiar', savedIt: 'Ya lo guardé',
    signedInAs: 'Conectado como', logout: 'Salir', phAddEmail: 'añade correo para restablecer contraseña', save: 'Guardar',
    phAddFriend: 'Añadir amigo por usuario', add: 'Añadir', requests: 'Solicitudes', accept: 'Aceptar',
    sentWaiting: 'Enviada — esperando', friendsCount: 'Amigos ({n})', noFriends: 'Aún no tienes amigos — añade a alguien por su usuario.',
    invite: 'Invitar', onlineInvite: 'Puedes invitar a tu sala a los amigos conectados.',
    cancelRequest: 'Cancelar solicitud', unfriend: 'Eliminar amigo', joinBtn: 'Unirse', invitedYou: '{name} te invitó a la partida',
    leaderboardTitle: 'Clasificación', loading: 'Cargando…', yourStats: 'Tus estadísticas', statWins: 'victorias', statGames: 'partidas',
    statBestRound: 'mejor ronda', statAccuracy: 'precisión', statRank: 'puesto',
    accuracyExplain: 'Precisión = proporción de tus decisiones de robar/cambiar que fueron la mejor jugada según lo que sabías en ese momento.',
    loginForLb: 'Entra desde el menú Amigos para que tus partidas cuenten en la clasificación.', topPlayers: 'Mejores jugadores',
    lbPlayer: 'Jugador', lbWins: 'Victorias', lbAcc: 'Prec', noGames: 'Aún no hay partidas — ¡sé el primero!',
    ranked1v1: 'Clasificatoria 1v1', rankedNeedLogin: 'Entra para jugar clasificatorias — abre el menú Amigos.',
    rankedTag: 'Clasificatoria 1v1', rankedRules: 'Reglas estándar · con rating Glicko',
    rankedWaitOpp: 'Comparte el código — esperando a un rival…',
    ratingCol: 'Rating', recordCol: 'V–D', statRating: 'rating', statRanked: 'clasif.', unranked: 'sin rating',
    lbAllTime: 'Histórico', lbThisWeek: 'Esta semana', winsCol: 'Victorias', gamesCol: 'Partidas', noGamesWeek: 'Aún no hay partidas esta semana — ¡juega una!',
    lbWeekYou: 'Tú: #{rank} · {w} victorias en {g} partidas esta semana', lbWeekUnranked: 'Gana una partida para entrar en la tabla de esta semana.',
    ratingToast: 'Rating de clasificatoria: {rating} ({delta})',
    authCta: 'Entrar / Registrarse', authCtaSub: 'Guarda tus estadísticas, añade amigos y juega clasificatorias.',
    powerYours: 'Poder emparejado — ¡te toca!', powerOther: '{name} está usando un poder emparejado…',
    recentGames: 'Partidas recientes', noHistory: 'Aún no hay partidas — ¡juega una ronda!',
    liveGames: 'Partidas en vivo — toca para unirte',
    finalMatch: '¡Última oportunidad para emparejar!', finalMatchSub: 'Revelando puntuaciones…',
    histShed: 'Cartas soltadas (emparejes)', histPowers: 'Poderes usados',
    tierBronze: 'Bronce', tierSilver: 'Plata', tierGold: 'Oro', tierPlatinum: 'Platino', tierDiamond: 'Diamante', tierMaster: 'Maestro',
    achievementsLabel: 'Logros', achUnlocked: '¡Logro desbloqueado!',
    ach_first_win: 'Primera victoria', ach_red_king: 'Rey rojo', ach_perfect_round: 'Ronda perfecta', ach_shed3: 'Tiburón', ach_power3: 'Jugador de poder', ach_low_score: 'Peso pluma', ach_dutch_win: '¡Cantado!', ach_ranked_win: 'Victoria clasificatoria', ach_veteran: 'Veterano', ach_invite_1: 'Reclutador', ach_invite_5: 'Embajador', ach_invite_10: 'Evangelista', ach_streak_3: 'En racha', ach_streak_7: 'Imparable', ach_streak_30: 'Dedicado',
    achd_first_win: 'Gana tu primera ronda', achd_red_king: 'Ten un Rey rojo — vale 0', achd_perfect_round: 'Haz la mejor jugada en cada robo/cambio de una ronda', achd_shed3: 'Descarta 3+ cartas en una ronda', achd_power3: 'Activa 3+ poderes en una ronda', achd_low_score: 'Gana una ronda con 3 puntos o menos', achd_dutch_win: 'Canta Dutch y gana la ronda', achd_ranked_win: 'Gana una partida clasificatoria 1v1', achd_veteran: 'Juega 25 partidas', achd_invite_1: 'Invita a un amigo que se registre', achd_invite_5: 'Consigue 5 registros', achd_invite_10: 'Consigue 10 registros', achd_streak_3: 'Juega 3 días seguidos', achd_streak_7: 'Juega 7 días seguidos', achd_streak_30: 'Juega 30 días seguidos',
    liveNow: '{p} en línea · {g} partidas activas',
    inviteFriends: 'Invita amigos', inviteCopied: '¡Enlace de invitación copiado!', inviteNeedLogin: 'Entra para obtener tu enlace de invitación.', statInvited: 'invitados',
    shareText: '¡Juega a Dutch conmigo — gana el que tenga menos puntos!', referralJoined: '¡Un amigo se unió con tu invitación! ({n} en total)',
    cardBacksLabel: 'Reversos', cardBacksHint: 'Desbloquea diseños jugando — todos en la mesa ven el reverso que equipas.',
    backEquip: 'Equipar', backEquippedTag: 'Equipado', backEquipped: '{name} equipado',
    back_classic: 'Clásico', back_crimson: 'Carmesí', back_emerald: 'Esmeralda', back_amber: 'Ámbar', back_royal: 'Real', back_noir: 'Negro',
    backReqDefault: 'Siempre tuyo', backReqCrimson: 'Gana una partida', backReqEmerald: 'Juega 10 partidas',
    backReqAmber: 'Invita a un amigo', backReqRoyal: 'Consigue 5 logros', backReqNoir: 'Alcanza Platino (1700)',
    back_ocean: 'Océano', back_rose: 'Rosa', back_sunset: 'Ocaso', back_frost: 'Escarcha', back_orchid: 'Orquídea', back_aurora: 'Aurora',
    backReqOcean: 'Juega 25 partidas', backReqRose: 'Gana 5 partidas', backReqSunset: 'Gana 25 partidas',
    backReqFrost: 'Invita a 3 amigos', backReqOrchid: 'Consigue 10 logros', backReqAurora: 'Alcanza Maestro (2000)',
    back_welcome: 'Bienvenida', backReqWelcome: 'Únete con la invitación de un amigo', ach_welcomed: 'Bienvenido', achd_welcomed: 'Únete con el enlace de invitación de un amigo',
    welcomeRewardMsg: '¡Bienvenido! Desbloqueaste el reverso Bienvenida por unirte con un amigo.', refNudge: '{name} te invitó — regístrate para desbloquear un reverso de regalo.',
    tableFeltsLabel: 'Tapete', tableFeltsHint: 'Elige el color de tu mesa — solo para tu vista.',
    felt_classic: 'Esmeralda', felt_midnight: 'Medianoche', felt_slate: 'Pizarra', felt_crimson: 'Carmesí', felt_royal: 'Real', felt_sunrise: 'Amanecer',
    feltReqDefault: 'Siempre tuyo', feltReqMidnight: 'Juega 5 partidas', feltReqSlate: 'Juega 20 partidas',
    feltReqCrimson: 'Gana 3 partidas', feltReqRoyal: 'Consigue 3 logros', feltReqSunrise: 'Alcanza Oro (1550)',
    lockerTip: 'Casillero', lockerTitle: 'Casillero', lockerBtn: 'Personalizar', lockerNeedLogin: 'Inicia sesión para desbloquear y equipar cosméticos.',
    quickPlay: 'Juego rápido', quickPlaySub: 'Partida instantánea vs 3 bots', quickPlayer: 'Jugador',
    emblemsLabel: 'Emblemas', emblemsHint: 'Una insignia en tu avatar que ve toda la mesa.',
    em_default: 'Inicial', em_clover: 'Trébol', em_gift: 'Regalo', em_star: 'Estrella', em_fox: 'Zorro', em_joker: 'Comodín', em_crown: 'Corona', em_dragon: 'Dragón',
    emReqDefault: 'Siempre tuyo', emReqClover: 'Juega 3 partidas', emReqGift: 'Invita a un amigo', emReqStar: 'Gana 3 partidas',
    emReqFox: 'Juega 15 partidas', emReqJoker: 'Consigue 5 logros', emReqCrown: 'Alcanza Platino (1700)', emReqDragon: 'Gana 20 partidas',
    streakChip: 'racha de {n} días', streakTip: 'Juega una partida cada día para mantener tu racha.', streakToast: '¡Racha de {n} días!',
    statStreak: 'días de racha', statStreakBest: 'mejor {n}', viewProfile: 'Ver perfil', noAchievements: 'Aún no hay logros.', closeBtn: 'Cerrar',
    powerCards: 'Cartas de poder', powBasic: 'básico', powFull: 'completo',
    peekSelfMsg: '7/8: mira una de tus cartas', peekOtherMsg: ' 9/10: mira una carta de un rival',
    peekResolving: 'Resolviendo un vistazo…', opponentPeek: 'Carta revelada',
    tutStep: 'Paso {n} de {total}', tutBack: 'Atrás', tutNext: 'Siguiente', tutPlay: '¡A jugar!', tutClose: 'Cerrar',
    tutTitle1: 'Bienvenido a Dutch',
    tutBody1: 'Cada jugador recibe una fila de cartas boca abajo. El objetivo es simple: tener la <strong>puntuación total más baja</strong> cuando alguien cante “Dutch”. Cartas bajas bien, cartas altas mal — y la memoria importa.',
    tutTitle2: 'Cuánto valen las cartas',
    tutBody2: 'Las cartas numéricas valen su valor. <strong>As = 1</strong>, <strong>Jota = 11</strong>, <strong>Reina = 12</strong>.<br/>El truco: un <strong>Rey rojo vale 0</strong> (¡la mejor carta!), pero un <strong>Rey negro vale 13</strong> (la peor).',
    tutTitle3: 'Vistazo inicial',
    tutBody3: 'Antes de empezar, un jugador elige un número (0–4). Todos <strong>miran en secreto esa cantidad de sus propias cartas</strong>. ¡Intenta recordar cuáles son y dónde están!',
    tutTitle4: 'En tu turno',
    tutBody4: 'Haz <strong>una</strong> de dos cosas:<br/>• <strong>Cambia</strong> la carta boca arriba del descarte por una de tu fila — sustituye una carta alta por esta más baja para reducir tu puntuación.<br/>• <strong>Roba</strong> la carta superior del mazo al descarte — sobre todo para activar una carta de poder.<br/>Luego termina tu turno.',
    tutTitle5: 'Cartas de poder',
    tutBody5: 'Cuando una <strong>J</strong>, <strong>Q</strong> o <strong>A</strong> queda boca arriba (la robaste o la descartaste de tu fila) se activa su poder:<br/>• <strong>Jota</strong> — intercambia a ciegas dos cartas cualesquiera de la mesa.<br/>• <strong>Reina</strong> — mira en secreto cualquier carta.<br/>• <strong>As</strong> — da una carta boca abajo a cualquier jugador (subiendo su puntuación).',
    tutTitle6: 'Emparejar',
    tutBody6: 'Si sabes que una de tus cartas boca abajo tiene el <strong>mismo valor</strong> que la del descarte (p. ej. dos 7, o dos Reyes), toca <strong>Emparejar</strong> y elígela para soltarla — así tendrás una carta menos. ¡Puedes hacerlo <strong>incluso cuando no es tu turno</strong>! Pero si fallas, robas una <strong>carta de penalización</strong>. Al empezar un turno, el jugador espera unos segundos para que todos tengan opción de emparejar.',
    tutTitle7: 'Cantar “Dutch”',
    tutBody7: '¿Crees que tienes el total más bajo? Juega tu turno y luego <strong>canta Dutch</strong>. Los demás tienen <strong>un último turno</strong>, luego se revelan todas las cartas y las puntuaciones. ¡Gana la más baja, así que cántalo cuando estés seguro!',
    tutTitle8: '¡Listo!',
    tutBody8: '<strong>Crea una partida</strong> y comparte el código con amigos, <strong>añade bots</strong> para practicar, o abre el menú Amigos para elegir un usuario y añadir amigos. ¡Diviértete!',
    tutTagBest: '0 — ¡la mejor!', tutTag1: '1', tutTagWorst: '13 — la peor', tutTagSwap: 'cambio', tutTagPeek: 'mirar',
    tutTagGive: 'dar', tutTagDiscard: 'descarte', tutTagYourCard: 'tu carta',
  },
  fr: {
    tagline: 'Le score le plus bas gagne. Jouez où que vous soyez.',
    akaLine: 'Aussi appelé Cambio · Cabo · Golf · Pablo',
    createTitle: 'Créer une partie', createSub: 'Créez une table et invitez avec un code.',
    joinTitle: 'Rejoindre une partie', joinSub: "Entrez le code qu'on vous a partagé.",
    yourName: 'Votre nom', createGame: 'Créer', joinGame: 'Rejoindre', codePlaceholder: 'CODE',
    flip: 'Piocher', swap: 'Échanger avec la défausse', match: 'Associer', endTurn: 'Finir le tour',
    callDutch: 'Annoncer Dutch', playAgain: 'Rejouer', newMatch: 'Nouveau match', startGame: 'Commencer', leave: 'Quitter',
    leaveRoom: 'Quitter la salle', friends: 'Amis', chat: 'Chat', chatEmpty: 'Aucun message. Dites bonjour !',
    chatPlaceholder: 'Message…', send: 'Envoyer', howToPlay: 'Comment jouer', yourTurn: 'Votre tour',
    chooseLanguage: 'Choisissez votre langue', language: 'Langue',
    enterName: "Entrez d'abord votre nom.", enterCode: 'Entrez un code de salle.',
    roomCodeCopied: 'Code copié !', inviteLinkCopied: "Lien d'invitation copié !",
    recoveryCopied: 'Code de récupération copié !', playingGuest: 'En invité — créez ou rejoignez une partie ci-dessous.',
    enterUserPass: 'Entrez un identifiant et un mot de passe.', emailSaved: 'E-mail enregistré.',
    youWon: 'Gagné ! ({n} victoires)', gameRecorded: 'Partie enregistrée ({n} jouées)',
    roomShare: 'Code de salle — partagez-le', tapCopy: 'Touchez le code pour copier', copyInvite: "Copier le lien d'invitation",
    copyLink: 'Copier le lien', inviteMsg: 'Rejoins ma partie de Dutch — le score le plus bas gagne !',
    addBotTitle: 'Ajouter un bot', houseRules: 'Règles', cardsEach: 'Cartes chacun', matchWindowLbl: "Fenêtre d'association",
    mode_classic: 'Classique', mode_blitz: 'Blitz', mode_powers: 'Pouvoirs', mode_marathon: 'Marathon',
    modeTipClassic: 'Règles standard — 4 cartes, pouvoirs de base', modeTipBlitz: 'Rapide : tours de 15s, fenêtre courte', modeTipPowers: 'Tous les pouvoirs actifs', modeTipMarathon: '6 cartes, pouvoirs complets, rythme détendu',
    matchingLbl: 'Association', turnLimitLbl: 'Limite de tour', optOff: 'non', optOn: 'oui',
    needTwo: 'Il faut au moins 2 joueurs.', readyPlayers: 'Prêt — {n} joueurs',
    waitingHost: "En attente du lancement par l'hôte…", hostTag: 'hôte', youTag: 'vous', removeBot: 'Retirer le bot',
    rulesSummary: '{cards} cartes · fenêtre de {win}s · association {matching} · {limit}',
    turnLimitVal: 'limite de {n}s par tour', noTurnLimit: 'sans limite de tour',
    diffEasy: 'Facile', diffMedium: 'Moyen', diffMed: 'Moy', diffHard: 'Difficile', diffImpossible: 'Impossible',
    choosePeek: 'Choisissez combien de cartes regarder', isChoosing: '{name} choisit',
    peekSub: "Avant de commencer, chacun regarde en privé ce nombre de ses propres {n} cartes.",
    hangTight: 'Un instant…', donePeeking: 'Terminé',
    drawLbl: 'Pioche', discardLbl: 'Défausse', yourHand: 'Votre main', yourHandDutch: 'Votre main — vous avez annoncé Dutch',
    roomTag: 'Salle {code}',
    matchingPick: 'Association — choisissez une carte', playPaused: 'Jeu en pause',
    xMatching: '{name} associe', playPausedE: 'Jeu en pause…',
    yourTurnPeek: 'À vous de regarder', lookAtCards: 'Regardez {n} de vos cartes ({done}/{n} faites)',
    xPeeking: '{name} regarde ses cartes', everyoneHang: 'Les autres, patientez…',
    xTurn: 'Tour de {name}', finalRound: 'Dernier tour ! {name} a annoncé Dutch — {n} tour(s) restant(s)',
    jackSecondMsg: 'Valet : choisissez la deuxième carte', jackFirstMsg: 'Valet : choisissez la première carte à échanger',
    jackResolving: 'Résolution du Valet…', queenPickMsg: "Dame : choisissez une carte à regarder", queenResolving: 'Résolution de la Dame…',
    aceChooseMsg: 'As : choisissez qui reçoit une carte face cachée', aceResolving: "Résolution de l'As…",
    endOrDutch: 'Finissez votre tour — ou annoncez Dutch', xFinishing: '{name} finit son tour…',
    waitingForX: 'En attente de {name}…', matchPrompt: 'Association ! Touchez une de vos cartes du même rang que la défausse ({card}). Erreur = carte de pénalité.',
    cancel: 'Annuler', xMatchingPaused: '{name} associe — jeu en pause',
    clickOwnCard: 'Touchez une de vos cartes ci-dessus.', youCanAct: 'Vous pourrez agir dans {n}s — tout le monde peut associer la défausse maintenant.',
    jackClickSecond: 'Touchez la deuxième carte à échanger.', jackClickAny: "Touchez n'importe quelle carte pour l'échange à l'aveugle.",
    queenClickAny: "Touchez n'importe quelle carte de la table pour la regarder.",
    tagLeft: 'PARTI', tagTurn: 'TOUR', tagOffline: 'HORS LIGNE',
    roundOver: 'Fin de la manche', allRevealed: 'Cartes révélées', winner: 'GAGNANT', ptsUnit: 'pts',
    shareResult: 'Partager', shareWin: 'Partagez votre victoire', shareSaved: 'Image enregistrée et lien copié !', shareNoResult: 'Aucun résultat à partager.',
    shareWonText: "J'ai gagné à Dutch avec {total} points ! Le plus bas score gagne — jouez gratuitement :", sharePlayText: 'Je joue à Dutch — le jeu de cartes où le score le plus bas gagne :',
    waitingNewRound: "En attente d'une nouvelle manche par l'hôte…", matchStandings: 'Classement · {n} manches',
    yourPeek: 'Votre coup d’œil', queensPeek: 'Coup d’œil de la Dame', gotIt: 'Compris',
    soundTip: 'Son', leaderboardTip: 'Classement',
    login: 'Connexion', signup: 'Inscription',
    recoverIntro: 'Entrez votre identifiant et votre code de récupération pour revenir et créer un nouveau mot de passe.',
    phUsername: 'identifiant', phRecoveryCode: 'code de récupération', phNewPw: 'nouveau mot de passe (min 6)', resetLogin: 'Réinitialiser et se connecter',
    orEmailReset: 'Ou envoyez-moi un lien par e-mail', phUserOrEmail: 'identifiant ou e-mail', backToLogin: '← Retour à la connexion',
    signupIntro: 'Créez un compte pour que vos amis vous trouvent et vous connecter depuis tout appareil.',
    loginIntro: 'Connectez-vous pour voir vos amis et invitations.', phUsernameRules: 'identifiant (3–16 lettres/chiffres)',
    phPassword: 'mot de passe (min 6)', phEmailOpt: 'e-mail (facultatif — pour réinitialiser)',
    createAccount: 'Créer un compte', forgotPw: 'Mot de passe oublié ?', playGuest: 'Jouer en invité →',
    saveRecovery: 'Enregistrez votre code de récupération',
    recoveryExplain: "Pas de réinitialisation par e-mail. Si vous oubliez votre mot de passe, ce code est le seul moyen de récupérer votre compte. Gardez-le en lieu sûr.",
    copy: 'Copier', savedIt: "C'est enregistré",
    signedInAs: 'Connecté en tant que', logout: 'Déconnexion', phAddEmail: 'ajoutez un e-mail pour réinitialiser', save: 'Enregistrer',
    phAddFriend: "Ajouter un ami par identifiant", add: 'Ajouter', requests: 'Demandes', accept: 'Accepter',
    sentWaiting: 'Envoyée — en attente', friendsCount: 'Amis ({n})', noFriends: "Aucun ami pour l'instant — ajoutez quelqu'un par son identifiant.",
    invite: 'Inviter', onlineInvite: 'Les amis en ligne peuvent être invités directement dans votre salle.',
    cancelRequest: 'Annuler la demande', unfriend: 'Retirer', joinBtn: 'Rejoindre', invitedYou: '{name} vous invite à la partie',
    leaderboardTitle: 'Classement', loading: 'Chargement…', yourStats: 'Vos stats', statWins: 'victoires', statGames: 'parties',
    statBestRound: 'meilleure manche', statAccuracy: 'précision', statRank: 'rang',
    accuracyExplain: 'Précision = part de vos décisions de pioche/échange qui étaient le meilleur coup selon ce que vous saviez à ce moment-là.',
    loginForLb: 'Connectez-vous depuis le menu Amis pour que vos parties comptent au classement.', topPlayers: 'Meilleurs joueurs',
    lbPlayer: 'Joueur', lbWins: 'Victoires', lbAcc: 'Préc', noGames: 'Aucune partie jouée — soyez le premier !',
    ranked1v1: 'Classé 1v1', rankedNeedLogin: 'Connectez-vous pour jouer en classé — ouvrez le menu Amis.',
    rankedTag: 'Classé 1v1', rankedRules: 'Règles standard · classement Glicko',
    rankedWaitOpp: 'Partagez le code — en attente d\'un adversaire…',
    ratingCol: 'Rating', recordCol: 'V–D', statRating: 'rating', statRanked: 'classé', unranked: 'non classé',
    lbAllTime: 'Général', lbThisWeek: 'Cette semaine', winsCol: 'Victoires', gamesCol: 'Parties', noGamesWeek: 'Aucune partie cette semaine — jouez-en une !',
    lbWeekYou: 'Vous : #{rank} · {w} victoires en {g} parties cette semaine', lbWeekUnranked: 'Gagnez une partie pour rejoindre le classement de la semaine.',
    ratingToast: 'Rating classé : {rating} ({delta})',
    authCta: 'Connexion / Inscription', authCtaSub: 'Enregistrez vos stats, ajoutez des amis et jouez en classé.',
    powerYours: 'Pouvoir associé — à vous !', powerOther: '{name} utilise un pouvoir associé…',
    recentGames: 'Parties récentes', noHistory: 'Aucune partie — jouez une manche !',
    liveGames: 'Parties en direct — touchez pour rejoindre',
    finalMatch: "Dernière chance d'associer !", finalMatchSub: 'Révélation des scores…',
    histShed: 'Cartes posées (associations)', histPowers: 'Pouvoirs utilisés',
    tierBronze: 'Bronze', tierSilver: 'Argent', tierGold: 'Or', tierPlatinum: 'Platine', tierDiamond: 'Diamant', tierMaster: 'Maître',
    achievementsLabel: 'Succès', achUnlocked: 'Succès débloqué',
    ach_first_win: 'Première victoire', ach_red_king: 'Roi rouge', ach_perfect_round: 'Manche parfaite', ach_shed3: 'Requin', ach_power3: 'Joueur de pouvoir', ach_low_score: 'Poids plume', ach_dutch_win: 'Bien annoncé', ach_ranked_win: 'Victoire classée', ach_veteran: 'Vétéran', ach_invite_1: 'Recruteur', ach_invite_5: 'Ambassadeur', ach_invite_10: 'Évangéliste', ach_streak_3: 'En feu', ach_streak_7: 'Inarrêtable', ach_streak_30: 'Assidu',
    achd_first_win: 'Gagnez votre première manche', achd_red_king: 'Ayez un Roi rouge — il vaut 0', achd_perfect_round: 'Faites le meilleur coup à chaque pioche/échange d\'une manche', achd_shed3: 'Défaussez 3+ cartes en une manche', achd_power3: 'Déclenchez 3+ pouvoirs en une manche', achd_low_score: 'Gagnez une manche avec 3 points ou moins', achd_dutch_win: 'Annoncez Dutch et gagnez la manche', achd_ranked_win: 'Gagnez une partie classée 1v1', achd_veteran: 'Jouez 25 parties', achd_invite_1: 'Invitez un ami qui s\'inscrit', achd_invite_5: 'Obtenez 5 inscriptions', achd_invite_10: 'Obtenez 10 inscriptions', achd_streak_3: 'Jouez 3 jours de suite', achd_streak_7: 'Jouez 7 jours de suite', achd_streak_30: 'Jouez 30 jours de suite',
    liveNow: '{p} en ligne · {g} parties en cours',
    inviteFriends: 'Inviter des amis', inviteCopied: "Lien d'invitation copié !", inviteNeedLogin: 'Connectez-vous pour obtenir votre lien.', statInvited: 'invités',
    shareText: 'Joue à Dutch avec moi — le score le plus bas gagne !', referralJoined: 'Un ami a rejoint avec votre invitation ! ({n} au total)',
    cardBacksLabel: 'Dos de cartes', cardBacksHint: 'Débloquez des motifs en jouant — toute la table voit le dos que vous équipez.',
    backEquip: 'Équiper', backEquippedTag: 'Équipé', backEquipped: '{name} équipé',
    back_classic: 'Classique', back_crimson: 'Cramoisi', back_emerald: 'Émeraude', back_amber: 'Ambre', back_royal: 'Royal', back_noir: 'Noir',
    backReqDefault: 'Toujours à vous', backReqCrimson: 'Gagnez une partie', backReqEmerald: 'Jouez 10 parties',
    backReqAmber: 'Invitez un ami', backReqRoyal: 'Obtenez 5 succès', backReqNoir: 'Atteignez Platine (1700)',
    back_ocean: 'Océan', back_rose: 'Rose', back_sunset: 'Couchant', back_frost: 'Givre', back_orchid: 'Orchidée', back_aurora: 'Aurore',
    backReqOcean: 'Jouez 25 parties', backReqRose: 'Gagnez 5 parties', backReqSunset: 'Gagnez 25 parties',
    backReqFrost: 'Invitez 3 amis', backReqOrchid: 'Obtenez 10 succès', backReqAurora: 'Atteignez Maître (2000)',
    back_welcome: 'Bienvenue', backReqWelcome: "Rejoignez via l'invitation d'un ami", ach_welcomed: 'Bienvenue', achd_welcomed: "Rejoignez via le lien d'invitation d'un ami",
    welcomeRewardMsg: "Bienvenue ! Vous avez débloqué le dos Bienvenue en rejoignant via un ami.", refNudge: "{name} vous a invité — inscrivez-vous pour débloquer un dos bonus !",
    tableFeltsLabel: 'Tapis', tableFeltsHint: 'Choisissez la couleur de votre table — pour votre vue seulement.',
    felt_classic: 'Émeraude', felt_midnight: 'Minuit', felt_slate: 'Ardoise', felt_crimson: 'Cramoisi', felt_royal: 'Royal', felt_sunrise: 'Aurore',
    feltReqDefault: 'Toujours à vous', feltReqMidnight: 'Jouez 5 parties', feltReqSlate: 'Jouez 20 parties',
    feltReqCrimson: 'Gagnez 3 parties', feltReqRoyal: 'Obtenez 3 succès', feltReqSunrise: 'Atteignez Or (1550)',
    lockerTip: 'Casier', lockerTitle: 'Casier', lockerBtn: 'Personnaliser', lockerNeedLogin: 'Connectez-vous pour débloquer et équiper des cosmétiques.',
    quickPlay: 'Partie rapide', quickPlaySub: 'Partie instantanée contre 3 bots', quickPlayer: 'Joueur',
    emblemsLabel: 'Emblèmes', emblemsHint: 'Un badge affiché sur votre avatar, visible par toute la table.',
    em_default: 'Initiale', em_clover: 'Trèfle', em_gift: 'Cadeau', em_star: 'Étoile', em_fox: 'Renard', em_joker: 'Joker', em_crown: 'Couronne', em_dragon: 'Dragon',
    emReqDefault: 'Toujours à vous', emReqClover: 'Jouez 3 parties', emReqGift: 'Invitez un ami', emReqStar: 'Gagnez 3 parties',
    emReqFox: 'Jouez 15 parties', emReqJoker: 'Obtenez 5 succès', emReqCrown: 'Atteignez Platine (1700)', emReqDragon: 'Gagnez 20 parties',
    streakChip: 'série de {n} jours', streakTip: 'Jouez une partie chaque jour pour garder votre série.', streakToast: 'Série de {n} jours !',
    statStreak: 'jours de série', statStreakBest: 'record {n}', viewProfile: 'Voir le profil', noAchievements: 'Pas encore de succès.', closeBtn: 'Fermer',
    powerCards: 'Cartes de pouvoir', powBasic: 'de base', powFull: 'complet',
    peekSelfMsg: '7/8 : regardez une de vos cartes', peekOtherMsg: "9/10 : regardez une carte d'un adversaire",
    peekResolving: 'Résolution du coup d’œil…', opponentPeek: 'Carte révélée',
    tutStep: 'Étape {n} sur {total}', tutBack: 'Retour', tutNext: 'Suivant', tutPlay: 'Jouons', tutClose: 'Fermer',
    tutTitle1: 'Bienvenue dans Dutch',
    tutBody1: "Chacun reçoit une rangée de cartes face cachée. Le but est simple : avoir le <strong>score total le plus bas</strong> quand quelqu'un annonce « Dutch ». Cartes basses = bien, cartes hautes = mal — et la mémoire compte.",
    tutTitle2: 'La valeur des cartes',
    tutBody2: 'Les cartes numérotées valent leur valeur. <strong>As = 1</strong>, <strong>Valet = 11</strong>, <strong>Dame = 12</strong>.<br/>L’astuce : un <strong>Roi rouge vaut 0</strong> (la meilleure carte !), mais un <strong>Roi noir vaut 13</strong> (la pire).',
    tutTitle3: 'Coup d’œil au début',
    tutBody3: "Avant de commencer, un joueur choisit un nombre (0–4). Chacun <strong>regarde en secret ce nombre de ses propres cartes</strong>. Essayez de retenir lesquelles et où !",
    tutTitle4: 'À votre tour',
    tutBody4: 'Faites <strong>une</strong> des deux choses :<br/>• <strong>Échangez</strong> la carte de la défausse dans votre rangée — remplacez une carte haute par celle-ci, plus basse, pour réduire votre score.<br/>• <strong>Piochez</strong> la carte du dessus vers la défausse — surtout pour déclencher une carte de pouvoir.<br/>Puis finissez votre tour.',
    tutTitle5: 'Cartes de pouvoir',
    tutBody5: "Quand un <strong>V</strong>, une <strong>D</strong> ou un <strong>A</strong> se retrouve face visible (piochée ou défaussée de votre rangée), son pouvoir s'active :<br/>• <strong>Valet</strong> — échangez à l'aveugle deux cartes de la table.<br/>• <strong>Dame</strong> — regardez en secret une carte.<br/>• <strong>As</strong> — donnez une carte face cachée à un joueur (augmentant son score).",
    tutTitle6: 'Association',
    tutBody6: "Si vous savez qu'une de vos cartes face cachée a le <strong>même rang</strong> que la défausse (p. ex. deux 7, ou deux Rois), touchez <strong>Associer</strong> et choisissez-la pour vous en défaire — vous avez une carte de moins. Possible <strong>même hors de votre tour</strong> ! Mais en cas d'erreur, vous piochez une <strong>carte de pénalité</strong>. Au début d'un tour, le joueur attend quelques secondes pour laisser à tous une chance d'associer.",
    tutTitle7: 'Annoncer « Dutch »',
    tutBody7: "Vous pensez avoir le total le plus bas ? Jouez votre tour puis <strong>annoncez Dutch</strong>. Les autres ont <strong>un dernier tour</strong>, puis toutes les cartes se retournent et les scores sont révélés. Le plus bas gagne — annoncez quand vous êtes sûr !",
    tutTitle8: 'Vous êtes prêt !',
    tutBody8: '<strong>Créez une partie</strong> et partagez le code avec vos amis, <strong>ajoutez des bots</strong> pour vous entraîner, ou ouvrez le menu Amis pour choisir un identifiant et ajouter des amis. Amusez-vous !',
    tutTagBest: '0 — la meilleure !', tutTag1: '1', tutTagWorst: '13 — la pire', tutTagSwap: 'échange', tutTagPeek: 'regard',
    tutTagGive: 'donner', tutTagDiscard: 'défausse', tutTagYourCard: 'votre carte',
  },
  de: {
    tagline: 'Niedrigste Punktzahl gewinnt. Spiele von überall.',
    akaLine: 'Auch bekannt als Cambio · Cabo · Golf · Pablo',
    createTitle: 'Spiel erstellen', createSub: 'Neuen Tisch starten und mit Code einladen.',
    joinTitle: 'Spiel beitreten', joinSub: 'Gib den geteilten Code ein.',
    yourName: 'Dein Name', createGame: 'Erstellen', joinGame: 'Beitreten', codePlaceholder: 'CODE',
    flip: 'Vom Stapel ziehen', swap: 'Mit Ablage tauschen', match: 'Ablegen', endTurn: 'Zug beenden',
    callDutch: 'Dutch ansagen', playAgain: 'Nochmal spielen', newMatch: 'Neues Match', startGame: 'Starten', leave: 'Verlassen',
    leaveRoom: 'Raum verlassen', friends: 'Freunde', chat: 'Chat', chatEmpty: 'Noch keine Nachrichten. Sag Hallo!',
    chatPlaceholder: 'Nachricht…', send: 'Senden', howToPlay: 'Spielanleitung', yourTurn: 'Du bist dran',
    chooseLanguage: 'Wähle deine Sprache', language: 'Sprache',
    enterName: 'Gib zuerst deinen Namen ein.', enterCode: 'Gib einen Raumcode ein.',
    roomCodeCopied: 'Code kopiert!', inviteLinkCopied: 'Einladungslink kopiert!',
    recoveryCopied: 'Wiederherstellungscode kopiert!', playingGuest: 'Als Gast — erstelle oder tritt unten einem Spiel bei.',
    enterUserPass: 'Gib Benutzername und Passwort ein.', emailSaved: 'E-Mail gespeichert.',
    youWon: 'Gewonnen! ({n} Siege)', gameRecorded: 'Spiel gespeichert ({n} gespielt)',
    roomShare: 'Raumcode — teile ihn', tapCopy: 'Tippe den Code zum Kopieren', copyInvite: 'Einladungslink kopieren',
    copyLink: 'Link kopieren', inviteMsg: 'Komm in mein Dutch-Spiel — niedrigste Punktzahl gewinnt!',
    addBotTitle: 'Bot hinzufügen', houseRules: 'Hausregeln', cardsEach: 'Karten je Spieler', matchWindowLbl: 'Ablege-Fenster',
    mode_classic: 'Klassisch', mode_blitz: 'Blitz', mode_powers: 'Kräfte', mode_marathon: 'Marathon',
    modeTipClassic: 'Standardregeln — 4 Karten, einfache Kräfte', modeTipBlitz: 'Schnell: 15s-Züge, kurzes Fenster', modeTipPowers: 'Alle Kartenkräfte aktiv', modeTipMarathon: '6 Karten, volle Kräfte, entspanntes Tempo',
    matchingLbl: 'Ablegen', turnLimitLbl: 'Zug-Limit', optOff: 'aus', optOn: 'an',
    needTwo: 'Mindestens 2 Spieler nötig.', readyPlayers: 'Bereit — {n} Spieler',
    waitingHost: 'Warte auf den Host…', hostTag: 'Host', youTag: 'du', removeBot: 'Bot entfernen',
    rulesSummary: '{cards} Karten · {win}s Ablege-Fenster · Ablegen {matching} · {limit}',
    turnLimitVal: '{n}s Zug-Limit', noTurnLimit: 'kein Zug-Limit',
    diffEasy: 'Leicht', diffMedium: 'Mittel', diffMed: 'Mit', diffHard: 'Schwer', diffImpossible: 'Unmöglich',
    choosePeek: 'Wähle die Anzahl zum Ansehen', isChoosing: '{name} wählt',
    peekSub: 'Vor Spielbeginn sieht sich jeder heimlich so viele seiner eigenen {n} Karten an.',
    hangTight: 'Einen Moment…', donePeeking: 'Fertig',
    drawLbl: 'Stapel', discardLbl: 'Ablage', yourHand: 'Deine Hand', yourHandDutch: 'Deine Hand — du hast Dutch angesagt',
    roomTag: 'Raum {code}',
    matchingPick: 'Ablegen — wähle eine Karte', playPaused: 'Spiel pausiert',
    xMatching: '{name} legt ab', playPausedE: 'Spiel pausiert…',
    yourTurnPeek: 'Du darfst ansehen', lookAtCards: 'Sieh dir {n} deiner Karten an ({done}/{n} erledigt)',
    xPeeking: '{name} sieht sich Karten an', everyoneHang: 'Alle anderen, einen Moment…',
    xTurn: '{name} ist dran', finalRound: 'Letzte Runde! {name} hat Dutch angesagt — noch {n} Zug/Züge',
    jackSecondMsg: 'Bube: wähle die zweite Karte', jackFirstMsg: 'Bube: wähle die erste Karte zum Tauschen',
    jackResolving: 'Bube wird aufgelöst…', queenPickMsg: 'Dame: wähle eine Karte zum Ansehen', queenResolving: 'Dame wird aufgelöst…',
    aceChooseMsg: 'Ass: wähle, wer eine verdeckte Karte bekommt', aceResolving: 'Ass wird aufgelöst…',
    endOrDutch: 'Beende deinen Zug — oder sag Dutch an', xFinishing: '{name} beendet den Zug…',
    waitingForX: 'Warte auf {name}…', matchPrompt: 'Ablegen! Tippe eine deiner Karten mit demselben Rang wie die Ablage ({card}). Falsch = Strafkarte.',
    cancel: 'Abbrechen', xMatchingPaused: '{name} legt ab — Spiel pausiert',
    clickOwnCard: 'Tippe oben eine deiner eigenen Karten.', youCanAct: 'Du kannst in {n}s handeln — jeder kann jetzt die Ablage ablegen.',
    jackClickSecond: 'Tippe die zweite Karte zum Tauschen.', jackClickAny: 'Tippe eine beliebige Karte für den Blindtausch.',
    queenClickAny: 'Tippe eine beliebige Karte auf dem Tisch zum Ansehen.',
    tagLeft: 'WEG', tagTurn: 'ZUG', tagOffline: 'OFFLINE',
    roundOver: 'Runde vorbei', allRevealed: 'Alle Karten aufgedeckt', winner: 'SIEGER', ptsUnit: 'Pkt',
    shareResult: 'Teilen', shareWin: 'Teile deinen Sieg', shareSaved: 'Bild gespeichert & Link kopiert!', shareNoResult: 'Kein Ergebnis zum Teilen.',
    shareWonText: 'Ich habe Dutch mit {total} Punkten gewonnen! Niedrigste Punktzahl gewinnt — kostenlos spielen:', sharePlayText: 'Ich spiele Dutch — das Kartenspiel, bei dem die niedrigste Punktzahl gewinnt:',
    waitingNewRound: 'Warte auf eine neue Runde vom Host…', matchStandings: 'Gesamtstand · {n} Runden',
    yourPeek: 'Dein Blick', queensPeek: 'Blick der Dame', gotIt: 'Verstanden',
    soundTip: 'Ton', leaderboardTip: 'Bestenliste',
    login: 'Anmelden', signup: 'Registrieren',
    recoverIntro: 'Gib deinen Benutzernamen und Wiederherstellungscode ein, um zurückzukommen und ein neues Passwort zu setzen.',
    phUsername: 'Benutzername', phRecoveryCode: 'Wiederherstellungscode', phNewPw: 'neues Passwort (min. 6)', resetLogin: 'Zurücksetzen & anmelden',
    orEmailReset: 'Oder Link per E-Mail senden', phUserOrEmail: 'Benutzername oder E-Mail', backToLogin: '← Zurück zur Anmeldung',
    signupIntro: 'Erstelle ein Konto, damit Freunde dich finden und du dich von jedem Gerät anmelden kannst.',
    loginIntro: 'Melde dich an, um Freunde und Einladungen zu sehen.', phUsernameRules: 'Benutzername (3–16 Zeichen)',
    phPassword: 'Passwort (min. 6)', phEmailOpt: 'E-Mail (optional — für Passwort-Reset)',
    createAccount: 'Konto erstellen', forgotPw: 'Passwort vergessen?', playGuest: 'Als Gast spielen →',
    saveRecovery: 'Speichere deinen Wiederherstellungscode',
    recoveryExplain: 'Es gibt kein Zurücksetzen per E-Mail. Wenn du dein Passwort vergisst, ist dieser Code der einzige Weg zurück in dein Konto. Bewahre ihn sicher auf.',
    copy: 'Kopieren', savedIt: 'Gespeichert',
    signedInAs: 'Angemeldet als', logout: 'Abmelden', phAddEmail: 'E-Mail für Passwort-Reset hinzufügen', save: 'Speichern',
    phAddFriend: 'Freund per Benutzername hinzufügen', add: 'Hinzufügen', requests: 'Anfragen', accept: 'Annehmen',
    sentWaiting: 'Gesendet — wartend', friendsCount: 'Freunde ({n})', noFriends: 'Noch keine Freunde — füge jemanden per Benutzername hinzu.',
    invite: 'Einladen', onlineInvite: 'Online-Freunde können direkt in deinen Raum eingeladen werden.',
    cancelRequest: 'Anfrage abbrechen', unfriend: 'Entfernen', joinBtn: 'Beitreten', invitedYou: '{name} lädt dich ins Spiel ein',
    leaderboardTitle: 'Bestenliste', loading: 'Lädt…', yourStats: 'Deine Statistik', statWins: 'Siege', statGames: 'Spiele',
    statBestRound: 'beste Runde', statAccuracy: 'Genauigkeit', statRank: 'Rang',
    accuracyExplain: 'Genauigkeit = Anteil deiner Zieh-/Tausch-Entscheidungen, die der beste Zug waren, gemessen an dem, was du damals wusstest.',
    loginForLb: 'Melde dich im Freunde-Menü an, damit deine Spiele in der Bestenliste zählen.', topPlayers: 'Top-Spieler',
    lbPlayer: 'Spieler', lbWins: 'Siege', lbAcc: 'Gen', noGames: 'Noch keine Spiele — sei der Erste!',
    ranked1v1: 'Rangliste 1v1', rankedNeedLogin: 'Melde dich an, um ranked zu spielen — öffne das Freunde-Menü.',
    rankedTag: 'Rangliste 1v1', rankedRules: 'Standardregeln · Glicko-gewertet',
    rankedWaitOpp: 'Teile den Code — warte auf einen Gegner…',
    ratingCol: 'Wertung', recordCol: 'S–N', statRating: 'Wertung', statRanked: 'ranked', unranked: 'ohne Wertung',
    lbAllTime: 'Gesamt', lbThisWeek: 'Diese Woche', winsCol: 'Siege', gamesCol: 'Spiele', noGamesWeek: 'Diese Woche noch keine Spiele — spiel eins!',
    lbWeekYou: 'Du: #{rank} · {w} Siege in {g} Spielen diese Woche', lbWeekUnranked: 'Gewinne ein Spiel, um in die Wochenliste zu kommen.',
    ratingToast: 'Ranglisten-Wertung: {rating} ({delta})',
    authCta: 'Anmelden / Registrieren', authCtaSub: 'Statistiken speichern, Freunde hinzufügen, ranked spielen.',
    powerYours: 'Abgelegte Machtkarte — du bist dran!', powerOther: '{name} nutzt eine abgelegte Machtkarte…',
    recentGames: 'Letzte Spiele', noHistory: 'Noch keine Spiele — spiel eine Runde!',
    liveGames: 'Live-Spiele — zum Beitreten tippen',
    finalMatch: 'Letzte Chance zum Ablegen!', finalMatchSub: 'Punkte werden aufgedeckt…',
    histShed: 'Abgelegte Karten', histPowers: 'Machtkarten genutzt',
    tierBronze: 'Bronze', tierSilver: 'Silber', tierGold: 'Gold', tierPlatinum: 'Platin', tierDiamond: 'Diamant', tierMaster: 'Meister',
    achievementsLabel: 'Erfolge', achUnlocked: 'Erfolg freigeschaltet',
    ach_first_win: 'Erster Sieg', ach_red_king: 'Roter König', ach_perfect_round: 'Perfekte Runde', ach_shed3: 'Kartenhai', ach_power3: 'Machtspieler', ach_low_score: 'Federgewicht', ach_dutch_win: 'Angesagt', ach_ranked_win: 'Ranglisten-Sieg', ach_veteran: 'Veteran', ach_invite_1: 'Anwerber', ach_invite_5: 'Botschafter', ach_invite_10: 'Evangelist', ach_streak_3: 'In Flammen', ach_streak_7: 'Unaufhaltsam', ach_streak_30: 'Engagiert',
    achd_first_win: 'Gewinne deine erste Runde', achd_red_king: 'Halte einen roten König — er zählt 0', achd_perfect_round: 'Mache jeden Zug einer Runde optimal', achd_shed3: 'Wirf 3+ Karten in einer Runde ab', achd_power3: 'Löse 3+ Kartenkräfte in einer Runde aus', achd_low_score: 'Gewinne eine Runde mit 3 Punkten oder weniger', achd_dutch_win: 'Sage Dutch an und gewinne die Runde', achd_ranked_win: 'Gewinne ein gewertetes 1v1', achd_veteran: 'Spiele 25 Spiele', achd_invite_1: 'Lade einen Freund ein, der sich anmeldet', achd_invite_5: 'Erreiche 5 Anmeldungen', achd_invite_10: 'Erreiche 10 Anmeldungen', achd_streak_3: 'Spiele 3 Tage in Folge', achd_streak_7: 'Spiele 7 Tage in Folge', achd_streak_30: 'Spiele 30 Tage in Folge',
    liveNow: '{p} online · {g} laufende Spiele',
    inviteFriends: 'Freunde einladen', inviteCopied: 'Einladungslink kopiert!', inviteNeedLogin: 'Melde dich an, um deinen Link zu erhalten.', statInvited: 'eingeladen',
    shareText: 'Spiel Dutch mit mir — niedrigste Punktzahl gewinnt!', referralJoined: 'Ein Freund ist über deine Einladung beigetreten! ({n} insgesamt)',
    cardBacksLabel: 'Kartenrücken', cardBacksHint: 'Schalte Designs beim Spielen frei — alle am Tisch sehen den Rücken, den du ausrüstest.',
    backEquip: 'Ausrüsten', backEquippedTag: 'Ausgerüstet', backEquipped: '{name} ausgerüstet',
    back_classic: 'Klassisch', back_crimson: 'Karmesin', back_emerald: 'Smaragd', back_amber: 'Bernstein', back_royal: 'Königlich', back_noir: 'Noir',
    backReqDefault: 'Immer deins', backReqCrimson: 'Gewinne ein Spiel', backReqEmerald: 'Spiele 10 Spiele',
    backReqAmber: 'Lade einen Freund ein', backReqRoyal: 'Erringe 5 Erfolge', backReqNoir: 'Erreiche Platin (1700)',
    back_ocean: 'Ozean', back_rose: 'Rosé', back_sunset: 'Abendrot', back_frost: 'Frost', back_orchid: 'Orchidee', back_aurora: 'Aurora',
    backReqOcean: 'Spiele 25 Spiele', backReqRose: 'Gewinne 5 Spiele', backReqSunset: 'Gewinne 25 Spiele',
    backReqFrost: 'Lade 3 Freunde ein', backReqOrchid: 'Erringe 10 Erfolge', backReqAurora: 'Erreiche Meister (2000)',
    back_welcome: 'Willkommen', backReqWelcome: 'Tritt über die Einladung eines Freundes bei', ach_welcomed: 'Willkommen', achd_welcomed: 'Tritt über den Einladungslink eines Freundes bei',
    welcomeRewardMsg: 'Willkommen! Du hast den Kartenrücken Willkommen freigeschaltet, weil du über einen Freund beigetreten bist.', refNudge: '{name} hat dich eingeladen — melde dich an und schalte einen Bonus-Rücken frei!',
    tableFeltsLabel: 'Spieltisch', tableFeltsHint: 'Wähle die Farbe deines Tisches — nur für deine Ansicht.',
    felt_classic: 'Smaragd', felt_midnight: 'Mitternacht', felt_slate: 'Schiefer', felt_crimson: 'Karmesin', felt_royal: 'Königlich', felt_sunrise: 'Morgenrot',
    feltReqDefault: 'Immer deins', feltReqMidnight: 'Spiele 5 Spiele', feltReqSlate: 'Spiele 20 Spiele',
    feltReqCrimson: 'Gewinne 3 Spiele', feltReqRoyal: 'Erringe 3 Erfolge', feltReqSunrise: 'Erreiche Gold (1550)',
    lockerTip: 'Spind', lockerTitle: 'Spind', lockerBtn: 'Anpassen', lockerNeedLogin: 'Melde dich an, um Kosmetik freizuschalten und auszurüsten.',
    quickPlay: 'Schnelles Spiel', quickPlaySub: 'Sofortspiel gegen 3 Bots', quickPlayer: 'Spieler',
    emblemsLabel: 'Embleme', emblemsHint: 'Ein Abzeichen auf deinem Avatar, das der ganze Tisch sieht.',
    em_default: 'Initiale', em_clover: 'Kleeblatt', em_gift: 'Geschenk', em_star: 'Stern', em_fox: 'Fuchs', em_joker: 'Joker', em_crown: 'Krone', em_dragon: 'Drache',
    emReqDefault: 'Immer deins', emReqClover: 'Spiele 3 Spiele', emReqGift: 'Lade einen Freund ein', emReqStar: 'Gewinne 3 Spiele',
    emReqFox: 'Spiele 15 Spiele', emReqJoker: 'Erringe 5 Erfolge', emReqCrown: 'Erreiche Platin (1700)', emReqDragon: 'Gewinne 20 Spiele',
    streakChip: '{n}-Tage-Serie', streakTip: 'Spiele jeden Tag eine Partie, um deine Serie zu halten.', streakToast: '{n}-Tage-Serie!',
    statStreak: 'Tage-Serie', statStreakBest: 'Beste {n}', viewProfile: 'Profil ansehen', noAchievements: 'Noch keine Erfolge.', closeBtn: 'Schließen',
    powerCards: 'Machtkarten', powBasic: 'einfach', powFull: 'voll',
    peekSelfMsg: '7/8: sieh eine eigene Karte an', peekOtherMsg: '9/10: sieh die Karte eines Gegners an',
    peekResolving: 'Blick wird aufgelöst…', opponentPeek: 'Karte aufgedeckt',
    tutStep: 'Schritt {n} von {total}', tutBack: 'Zurück', tutNext: 'Weiter', tutPlay: 'Los geht’s', tutClose: 'Schließen',
    tutTitle1: 'Willkommen bei Dutch',
    tutBody1: 'Jeder erhält eine Reihe verdeckter Karten. Das Ziel ist einfach: die <strong>niedrigste Gesamtpunktzahl</strong> haben, wenn jemand „Dutch“ ansagt. Niedrige Karten gut, hohe Karten schlecht — und Gedächtnis zählt.',
    tutTitle2: 'Kartenwerte',
    tutBody2: 'Zahlenkarten zählen ihren Wert. <strong>Ass = 1</strong>, <strong>Bube = 11</strong>, <strong>Dame = 12</strong>.<br/>Der Clou: ein <strong>roter König zählt 0</strong> (die beste Karte!), aber ein <strong>schwarzer König zählt 13</strong> (die schlechteste).',
    tutTitle3: 'Blick zu Beginn',
    tutBody3: 'Vor Spielbeginn wählt ein Spieler eine Zahl (0–4). Dann sieht sich jeder <strong>heimlich so viele eigene Karten</strong> an. Merke dir, welche und wo!',
    tutTitle4: 'In deinem Zug',
    tutBody4: 'Mache <strong>eines</strong> von zwei Dingen:<br/>• <strong>Tausche</strong> die offene Ablagekarte in deine Reihe — ersetze eine hohe Karte durch diese niedrigere, um Punkte zu senken.<br/>• <strong>Ziehe</strong> die oberste Stapelkarte auf die Ablage — vor allem um eine Machtkarte auszulösen.<br/>Dann beende deinen Zug.',
    tutTitle5: 'Machtkarten',
    tutBody5: 'Wenn ein <strong>B</strong>, eine <strong>D</strong> oder ein <strong>A</strong> offen liegt (gezogen oder aus deiner Reihe abgelegt), wirkt die Macht:<br/>• <strong>Bube</strong> — tausche blind zwei beliebige Karten auf dem Tisch.<br/>• <strong>Dame</strong> — sieh dir heimlich eine Karte an.<br/>• <strong>Ass</strong> — gib einem Spieler eine verdeckte Karte (erhöht dessen Punkte).',
    tutTitle6: 'Ablegen',
    tutBody6: 'Wenn du weißt, dass eine deiner verdeckten Karten den <strong>gleichen Rang</strong> wie die Ablage hat (z. B. zwei 7er oder zwei Könige), tippe <strong>Ablegen</strong> und wähle sie — nun hast du eine Karte weniger. Das geht <strong>auch außerhalb deines Zuges</strong>! Doch bei Fehlgriff ziehst du eine <strong>Strafkarte</strong>. Zu Zugbeginn wartet der Spieler ein paar Sekunden, damit alle ablegen können.',
    tutTitle7: '„Dutch“ ansagen',
    tutBody7: 'Glaubst du, die niedrigste Summe zu haben? Spiele deinen Zug und <strong>sag Dutch an</strong>. Alle anderen haben <strong>einen letzten Zug</strong>, dann werden alle Karten aufgedeckt und Punkte gezeigt. Niedrigste gewinnt — sag es an, wenn du sicher bist!',
    tutTitle8: 'Du bist bereit!',
    tutBody8: '<strong>Erstelle ein Spiel</strong> und teile den Code mit Freunden, <strong>füge Bots</strong> zum Üben hinzu, oder öffne das Freunde-Menü, um einen Benutzernamen zu wählen und Freunde hinzuzufügen. Viel Spaß!',
    tutTagBest: '0 — beste!', tutTag1: '1', tutTagWorst: '13 — schlechteste', tutTagSwap: 'tauschen', tutTagPeek: 'ansehen',
    tutTagGive: 'geben', tutTagDiscard: 'Ablage', tutTagYourCard: 'deine Karte',
  },
  zh: {
    tagline: '分数最低者获胜。随时随地畅玩。',
    akaLine: '又名 Cambio · Cabo · Golf · Pablo',
    createTitle: '创建游戏', createSub: '开设新牌桌，用房间码邀请他人。',
    joinTitle: '加入游戏', joinSub: '输入别人分享给你的房间码。',
    yourName: '你的名字', createGame: '创建游戏', joinGame: '加入游戏', codePlaceholder: '房间码',
    flip: '从牌堆抽牌', swap: '与弃牌交换', match: '配对', endTurn: '结束回合',
    callDutch: '喊 Dutch', playAgain: '再玩一局', newMatch: '新的一局', startGame: '开始游戏', leave: '离开',
    leaveRoom: '离开房间', friends: '好友', chat: '聊天', chatEmpty: '还没有消息，打个招呼吧！',
    chatPlaceholder: '输入消息…', send: '发送', howToPlay: '玩法说明', yourTurn: '轮到你了',
    chooseLanguage: '选择你的语言', language: '语言',
    enterName: '请先输入你的名字。', enterCode: '请输入房间码。',
    roomCodeCopied: '房间码已复制！', inviteLinkCopied: '邀请链接已复制！',
    recoveryCopied: '恢复码已复制！', playingGuest: '以访客身份游玩 — 在下方创建或加入游戏。',
    enterUserPass: '请输入用户名和密码。', emailSaved: '邮箱已保存。',
    youWon: '你赢了！（{n} 胜）', gameRecorded: '对局已记录（已玩 {n} 局）',
    roomShare: '房间码 — 分享给好友', tapCopy: '点击房间码复制', copyInvite: '复制邀请链接',
    copyLink: '复制链接', inviteMsg: '来加入我的 Dutch 牌局 —— 分数最低者获胜！',
    addBotTitle: '添加机器人', houseRules: '房间规则', cardsEach: '每人手牌', matchWindowLbl: '配对窗口',
    mode_classic: '经典', mode_blitz: '闪电', mode_powers: '全能力', mode_marathon: '马拉松',
    modeTipClassic: '标准规则 —— 4 张牌，基础能力', modeTipBlitz: '快速：15 秒回合，短配对窗口', modeTipPowers: '开启所有卡牌能力', modeTipMarathon: '6 张牌，全能力，节奏轻松',
    matchingLbl: '配对', turnLimitLbl: '回合时限', optOff: '关', optOn: '开',
    needTwo: '至少需要 2 名玩家才能开始。', readyPlayers: '准备就绪 — {n} 名玩家',
    waitingHost: '等待房主开始游戏…', hostTag: '房主', youTag: '你', removeBot: '移除机器人',
    rulesSummary: '{cards} 张牌 · {win} 秒配对窗口 · 配对{matching} · {limit}',
    turnLimitVal: '{n} 秒回合时限', noTurnLimit: '无回合时限',
    diffEasy: '简单', diffMedium: '中等', diffMed: '中', diffHard: '困难', diffImpossible: '地狱',
    choosePeek: '选择偷看的张数', isChoosing: '{name} 正在选择',
    peekSub: '开始前，每位玩家将私下查看自己 {n} 张手牌中的这么多张。',
    hangTight: '稍等…', donePeeking: '看好了',
    drawLbl: '牌堆', discardLbl: '弃牌', yourHand: '你的手牌', yourHandDutch: '你的手牌 — 你喊了 Dutch',
    roomTag: '房间 {code}',
    matchingPick: '配对中 — 选一张牌', playPaused: '游戏暂停',
    xMatching: '{name} 正在配对', playPausedE: '游戏暂停…',
    yourTurnPeek: '轮到你偷看', lookAtCards: '查看你的 {n} 张牌（已看 {done}/{n}）',
    xPeeking: '{name} 正在查看手牌', everyoneHang: '其他人稍等…',
    xTurn: '{name} 的回合', finalRound: '最后一轮！{name} 喊了 Dutch — 还剩 {n} 个回合',
    jackSecondMsg: 'J：选择第二张牌', jackFirstMsg: 'J：选择要交换的第一张牌',
    jackResolving: '正在结算 J…', queenPickMsg: 'Q：选择任意一张牌偷看', queenResolving: '正在结算 Q…',
    aceChooseMsg: 'A：选择谁获得一张暗牌', aceResolving: '正在结算 A…',
    endOrDutch: '结束你的回合 — 或喊 Dutch', xFinishing: '{name} 正在结束回合…',
    waitingForX: '等待 {name}…', matchPrompt: '配对！点击你与弃牌（{card}）同点数的一张牌。配错 = 罚一张牌。',
    cancel: '取消', xMatchingPaused: '{name} 正在配对 — 游戏暂停',
    clickOwnCard: '点击上方你自己的一张牌。', youCanAct: '{n} 秒后可行动 — 现在任何人都可以配对弃牌。',
    jackClickSecond: '点击要交换的第二张牌。', jackClickAny: '点击桌上任意一张牌开始盲换。',
    queenClickAny: '点击桌上任意一张牌偷看。',
    tagLeft: '已离开', tagTurn: '回合', tagOffline: '离线',
    roundOver: '本轮结束', allRevealed: '所有牌已亮出', winner: '胜者', ptsUnit: '分',
    shareResult: '分享战绩', shareWin: '分享你的胜利', shareSaved: '图片已保存，链接已复制！', shareNoResult: '没有可分享的结果。',
    shareWonText: '我在 Dutch 以 {total} 分获胜！分数最低者获胜 —— 免费来玩：', sharePlayText: '我正在玩 Dutch —— 分数最低者获胜的卡牌游戏：',
    waitingNewRound: '等待房主开始新一轮…', matchStandings: '总积分榜 · {n} 轮',
    yourPeek: '你的偷看', queensPeek: 'Q 的偷看', gotIt: '知道了',
    soundTip: '声音', leaderboardTip: '排行榜',
    login: '登录', signup: '注册',
    recoverIntro: '输入你的用户名和恢复码即可重新登录并设置新密码。',
    phUsername: '用户名', phRecoveryCode: '恢复码', phNewPw: '新密码（至少 6 位）', resetLogin: '重置并登录',
    orEmailReset: '或给我发送重置链接邮件', phUserOrEmail: '用户名或邮箱', backToLogin: '← 返回登录',
    signupIntro: '创建账户，好友便能找到你，你也能在任意设备登录。',
    loginIntro: '登录以查看好友和邀请。', phUsernameRules: '用户名（3–16 位字母/数字）',
    phPassword: '密码（至少 6 位）', phEmailOpt: '邮箱（可选 — 用于重置密码）',
    createAccount: '创建账户', forgotPw: '忘记密码？', playGuest: '以访客身份游玩 →',
    saveRecovery: '保存你的恢复码',
    recoveryExplain: '没有邮箱重置。如果你忘记密码，这个恢复码是找回账户的唯一方法。请妥善保管。',
    copy: '复制', savedIt: '我已保存',
    signedInAs: '已登录为', logout: '登出', phAddEmail: '添加邮箱以便重置密码', save: '保存',
    phAddFriend: '按用户名添加好友', add: '添加', requests: '好友请求', accept: '接受',
    sentWaiting: '已发送 — 等待中', friendsCount: '好友（{n}）', noFriends: '还没有好友 — 按用户名添加一个吧。',
    invite: '邀请', onlineInvite: '在线好友可以直接被邀请进你的房间。',
    cancelRequest: '取消请求', unfriend: '删除好友', joinBtn: '加入', invitedYou: '{name} 邀请你加入游戏',
    leaderboardTitle: '排行榜', loading: '加载中…', yourStats: '你的战绩', statWins: '胜场', statGames: '总场次',
    statBestRound: '最佳单轮', statAccuracy: '准确率', statRank: '排名',
    accuracyExplain: '准确率 = 在你当时已知信息下，你的抽牌/交换决策中属于最佳选择的比例。',
    loginForLb: '在好友菜单中登录后你的对局才会计入排行榜。', topPlayers: '顶尖玩家',
    lbPlayer: '玩家', lbWins: '胜场', lbAcc: '准确', noGames: '还没有对局 — 来当第一人吧！',
    ranked1v1: '排位 1v1', rankedNeedLogin: '登录后可玩排位 — 打开好友菜单。',
    rankedTag: '排位 1v1', rankedRules: '标准规则 · Glicko 计分',
    rankedWaitOpp: '分享房间码 — 等待对手加入…',
    ratingCol: '评分', recordCol: '胜–负', statRating: '评分', statRanked: '排位', unranked: '暂无评分',
    lbAllTime: '总榜', lbThisWeek: '本周', winsCol: '胜场', gamesCol: '场次', noGamesWeek: '本周还没有对局 —— 来玩一局吧！',
    lbWeekYou: '你：第 {rank} 名 · 本周 {g} 局 {w} 胜', lbWeekUnranked: '赢一局即可进入本周榜单。',
    ratingToast: '排位评分：{rating}（{delta}）',
    authCta: '登录 / 注册', authCtaSub: '保存战绩、添加好友、畅玩排位。',
    powerYours: '配对能力牌 — 该你了！', powerOther: '{name} 正在使用配对的能力牌…',
    recentGames: '最近对局', noHistory: '还没有对局 —— 来玩一局吧！',
    liveGames: '进行中的对局 —— 点击加入',
    finalMatch: '最后的配对机会！', finalMatchSub: '正在亮出分数…',
    histShed: '打出的牌（配对）', histPowers: '使用的能力牌',
    tierBronze: '青铜', tierSilver: '白银', tierGold: '黄金', tierPlatinum: '铂金', tierDiamond: '钻石', tierMaster: '大师',
    achievementsLabel: '成就', achUnlocked: '成就解锁',
    ach_first_win: '首胜', ach_red_king: '红K', ach_perfect_round: '完美一轮', ach_shed3: '出牌高手', ach_power3: '能力大师', ach_low_score: '轻量级', ach_dutch_win: '喊中了', ach_ranked_win: '排位胜利', ach_veteran: '老兵', ach_invite_1: '招募者', ach_invite_5: '大使', ach_invite_10: '布道者', ach_streak_3: '火热', ach_streak_7: '势不可挡', ach_streak_30: '专注',
    achd_first_win: '赢下你的第一轮', achd_red_king: '持有红K —— 计 0 分', achd_perfect_round: '一轮中每次抽牌/换牌都是最优选择', achd_shed3: '一轮中甩出 3 张以上的牌', achd_power3: '一轮中触发 3 次以上卡牌能力', achd_low_score: '以 3 分或更少赢下一轮', achd_dutch_win: '喊 Dutch 并赢下该轮', achd_ranked_win: '赢一场排位 1v1', achd_veteran: '玩 25 局', achd_invite_1: '邀请一位注册的好友', achd_invite_5: '获得 5 次注册', achd_invite_10: '获得 10 次注册', achd_streak_3: '连续 3 天游玩', achd_streak_7: '连续 7 天游玩', achd_streak_30: '连续 30 天游玩',
    liveNow: '{p} 在线 · {g} 场进行中',
    inviteFriends: '邀请好友', inviteCopied: '邀请链接已复制！', inviteNeedLogin: '登录后获取你的邀请链接。', statInvited: '已邀请',
    shareText: '来和我一起玩 Dutch —— 分数最低者获胜！', referralJoined: '有好友通过你的邀请加入了！（共 {n} 人）',
    cardBacksLabel: '牌背', cardBacksHint: '边玩边解锁牌背样式 —— 你装备的牌背，牌桌上所有人都能看到。',
    backEquip: '装备', backEquippedTag: '已装备', backEquipped: '已装备 {name}',
    back_classic: '经典', back_crimson: '绯红', back_emerald: '翡翠', back_amber: '琥珀', back_royal: '皇家', back_noir: '暗夜',
    backReqDefault: '始终拥有', backReqCrimson: '赢一局', backReqEmerald: '玩 10 局',
    backReqAmber: '邀请一位好友', backReqRoyal: '获得 5 个成就', backReqNoir: '达到白金（1700）',
    back_ocean: '海洋', back_rose: '玫瑰', back_sunset: '日落', back_frost: '霜寒', back_orchid: '兰花', back_aurora: '极光',
    backReqOcean: '玩 25 局', backReqRose: '赢 5 局', backReqSunset: '赢 25 局',
    backReqFrost: '邀请 3 位好友', backReqOrchid: '获得 10 个成就', backReqAurora: '达到大师（2000）',
    back_welcome: '欢迎', backReqWelcome: '通过好友邀请加入', ach_welcomed: '受邀加入', achd_welcomed: '通过好友的邀请链接加入',
    welcomeRewardMsg: '欢迎！你因通过好友加入而解锁了「欢迎」牌背。', refNudge: '{name} 邀请了你 —— 注册即可解锁奖励牌背！',
    tableFeltsLabel: '牌桌', tableFeltsHint: '设置你的牌桌颜色 —— 仅你自己可见。',
    felt_classic: '翡翠', felt_midnight: '午夜', felt_slate: '石板', felt_crimson: '绯红', felt_royal: '皇家', felt_sunrise: '日出',
    feltReqDefault: '始终拥有', feltReqMidnight: '玩 5 局', feltReqSlate: '玩 20 局',
    feltReqCrimson: '赢 3 局', feltReqRoyal: '获得 3 个成就', feltReqSunrise: '达到黄金（1550）',
    lockerTip: '衣柜', lockerTitle: '衣柜', lockerBtn: '自定义', lockerNeedLogin: '登录后即可解锁并装备外观。',
    quickPlay: '快速游戏', quickPlaySub: '立即与 3 个机器人对战', quickPlayer: '玩家',
    emblemsLabel: '徽章', emblemsHint: '显示在你头像上的徽章，牌桌上所有人都能看到。',
    em_default: '首字母', em_clover: '四叶草', em_gift: '礼物', em_star: '星星', em_fox: '狐狸', em_joker: '小丑', em_crown: '皇冠', em_dragon: '巨龙',
    emReqDefault: '始终拥有', emReqClover: '玩 3 局', emReqGift: '邀请一位好友', emReqStar: '赢 3 局',
    emReqFox: '玩 15 局', emReqJoker: '获得 5 个成就', emReqCrown: '达到白金（1700）', emReqDragon: '赢 20 局',
    streakChip: '连续 {n} 天', streakTip: '每天玩一局以保持连胜天数。', streakToast: '连续 {n} 天！',
    statStreak: '连续天数', statStreakBest: '最佳 {n}', viewProfile: '查看资料', noAchievements: '暂无成就。', closeBtn: '关闭',
    powerCards: '能力牌', powBasic: '基础', powFull: '完整',
    peekSelfMsg: '7/8：查看你自己的一张牌', peekOtherMsg: '9/10：查看对手的一张牌',
    peekResolving: '正在结算偷看…', opponentPeek: '已亮出的牌',
    tutStep: '第 {n} / {total} 步', tutBack: '上一步', tutNext: '下一步', tutPlay: '开始游戏', tutClose: '关闭',
    tutTitle1: '欢迎来到 Dutch',
    tutBody1: '每位玩家都会得到一排背面朝上的牌。目标很简单：当有人喊出“Dutch”时，拥有<strong>最低的总分</strong>。小牌好、大牌差 —— 而记忆力很关键。',
    tutTitle2: '牌的分值',
    tutBody2: '数字牌按面值计分。<strong>A = 1</strong>，<strong>J = 11</strong>，<strong>Q = 12</strong>。<br/>特别之处：<strong>红色 K 为 0 分</strong>（全场最好的牌！），而<strong>黑色 K 为 13 分</strong>（最差）。',
    tutTitle3: '开局偷看',
    tutBody3: '开始前，一名玩家选一个数字（0–4）。然后每个人<strong>私下查看自己相应数量的牌</strong>。记住它们是什么、在哪里！',
    tutTitle4: '轮到你时',
    tutBody4: '在两件事中<strong>选一件</strong>：<br/>• <strong>交换</strong>：把正面朝上的弃牌换进你的一排 —— 用这张更小的牌替换掉大牌来降低分数。<br/>• <strong>抽牌</strong>：把牌堆顶的牌翻到弃牌堆 —— 主要用来触发能力牌。<br/>然后结束你的回合。',
    tutTitle5: '能力牌',
    tutBody5: '当一张 <strong>J</strong>、<strong>Q</strong> 或 <strong>A</strong> 正面朝上（你翻出的，或从你一排弃出的）时，其能力触发：<br/>• <strong>J</strong> —— 盲换桌上任意两张牌。<br/>• <strong>Q</strong> —— 秘密偷看任意一张牌。<br/>• <strong>A</strong> —— 给任意玩家一张暗牌（抬高其分数）。',
    tutTitle6: '配对',
    tutBody6: '如果你知道自己某张暗牌与弃牌堆顶牌<strong>点数相同</strong>（例如两张 7，或两张 K），点击<strong>配对</strong>并选中它打出 —— 这样你就少一张牌。<strong>即使不是你的回合也可以这么做</strong>！但猜错就要<strong>罚抽一张牌</strong>。每回合开始时，当前玩家会先等待几秒，让所有人都有机会配对。',
    tutTitle7: '喊“Dutch”',
    tutBody7: '觉得自己的总分最低了吗？先走完你的回合，然后<strong>喊 Dutch</strong>。其他人各有<strong>最后一个回合</strong>，随后所有牌亮出、公布分数。最低分获胜 —— 有把握时再喊！',
    tutTitle8: '你准备好了！',
    tutBody8: '<strong>创建一局游戏</strong>并把房间码分享给好友，<strong>添加机器人</strong>来练习，或打开好友菜单注册用户名并添加好友。玩得开心！',
    tutTagBest: '0 — 最好！', tutTag1: '1', tutTagWorst: '13 — 最差', tutTagSwap: '交换', tutTagPeek: '偷看',
    tutTagGive: '给牌', tutTagDiscard: '弃牌', tutTagYourCard: '你的牌',
  },
};
// Event-log templates (server sends structured {code, ...params}; the client localizes).
const LOGT = {
  en: {
    reshuffle: 'Draw pile was empty. Reshuffled the discard pile.',
    matching: '{name} is matching. Play paused.', flip: '{name} flipped {card}.',
    matched: '{name} matched {card} and dropped a card!',
    wrongMatch: '{name} tried to match {card}. Wrong! Drew a penalty card.',
    swap: '{name} swapped in {card}, discarded {old}.', dutch: '{name} called Dutch!',
    jack: '{name} used the Jack to blind-swap two cards.',
    queen: "{name} used the Queen to peek at {target}'s card.",
    peekSelf: '{name} peeked at their own card.', peekOther: "{name} peeked at {target}'s card.",
    noGive: 'No cards left to give.', ace: '{name} used the Ace to give {target} a card.',
    matchExpired: 'Match window expired. Play resumes.', autoplay: '{name} was {reason}. Auto-playing their turn.',
  },
  es: {
    reshuffle: 'El mazo estaba vacío — se rebarajó el descarte.',
    matching: '{name} está emparejando — juego en pausa.', flip: '{name} robó {card}.',
    matched: '¡{name} emparejó {card} y soltó una carta!',
    wrongMatch: '{name} intentó emparejar {card} — ¡mal! Roba una carta de penalización.',
    swap: '{name} cambió por {card} y descartó {old}.', dutch: '¡{name} cantó Dutch!',
    jack: '{name} usó la Jota para cambiar dos cartas a ciegas.',
    queen: '{name} usó la Reina para mirar la carta de {target}.',
    peekSelf: '{name} miró una de sus cartas.', peekOther: '{name} miró una carta de {target}.',
    noGive: 'No quedan cartas para dar.', ace: '{name} usó el As para dar una carta a {target}.',
    matchExpired: 'La ventana de emparejado terminó — se reanuda el juego.', autoplay: '{name} estaba {reason} — se juega su turno automáticamente.',
  },
  fr: {
    reshuffle: 'La pioche était vide — la défausse a été remélangée.',
    matching: '{name} associe — jeu en pause.', flip: '{name} a pioché {card}.',
    matched: '{name} a associé {card} et posé une carte !',
    wrongMatch: "{name} a tenté d'associer {card} — raté ! Pioche une carte de pénalité.",
    swap: '{name} a échangé pour {card} et défaussé {old}.', dutch: '{name} a annoncé Dutch !',
    jack: "{name} a utilisé le Valet pour échanger deux cartes à l'aveugle.",
    queen: '{name} a utilisé la Dame pour regarder la carte de {target}.',
    peekSelf: '{name} a regardé une de ses cartes.', peekOther: '{name} a regardé une carte de {target}.',
    noGive: 'Plus de cartes à donner.', ace: "{name} a utilisé l'As pour donner une carte à {target}.",
    matchExpired: "La fenêtre d'association est terminée — le jeu reprend.", autoplay: '{name} était {reason} — son tour est joué automatiquement.',
  },
  de: {
    reshuffle: 'Der Stapel war leer — die Ablage wurde neu gemischt.',
    matching: '{name} legt ab — Spiel pausiert.', flip: '{name} zog {card}.',
    matched: '{name} legte {card} ab und wurde eine Karte los!',
    wrongMatch: '{name} wollte {card} ablegen — falsch! Zieht eine Strafkarte.',
    swap: '{name} tauschte {card} ein und legte {old} ab.', dutch: '{name} hat Dutch angesagt!',
    jack: '{name} nutzte den Buben für einen Blindtausch zweier Karten.',
    queen: '{name} nutzte die Dame, um die Karte von {target} anzusehen.',
    peekSelf: '{name} sah eine eigene Karte an.', peekOther: '{name} sah eine Karte von {target} an.',
    noGive: 'Keine Karten mehr zum Geben.', ace: '{name} nutzte das Ass, um {target} eine Karte zu geben.',
    matchExpired: 'Das Ablege-Fenster ist abgelaufen — das Spiel geht weiter.', autoplay: '{name} war {reason} — der Zug wird automatisch gespielt.',
  },
  zh: {
    reshuffle: '牌堆已空 —— 重新洗入弃牌堆。',
    matching: '{name} 正在配对 —— 游戏暂停。', flip: '{name} 抽到了 {card}。',
    matched: '{name} 用 {card} 配对成功，打出一张牌！',
    wrongMatch: '{name} 尝试用 {card} 配对 —— 配错了！罚抽一张牌。',
    swap: '{name} 换入 {card}，弃掉 {old}。', dutch: '{name} 喊了 Dutch！',
    jack: '{name} 使用 J 盲换了两张牌。',
    queen: '{name} 使用 Q 偷看了 {target} 的一张牌。',
    peekSelf: '{name} 查看了自己的一张牌。', peekOther: '{name} 查看了 {target} 的一张牌。',
    noGive: '没有牌可以给了。', ace: '{name} 使用 A 给了 {target} 一张牌。',
    matchExpired: '配对窗口已结束 —— 游戏继续。', autoplay: '{name} {reason} —— 自动完成其回合。',
  },
};
const REASONS = {
  en: { stuck: 'stuck', disconnected: 'disconnected', idle: 'idle' },
  es: { stuck: 'atascado', disconnected: 'desconectado', idle: 'inactivo' },
  fr: { stuck: 'bloqué', disconnected: 'déconnecté', idle: 'inactif' },
  de: { stuck: 'hängen geblieben', disconnected: 'getrennt', idle: 'untätig' },
  zh: { stuck: '卡住', disconnected: '掉线', idle: '挂机' },
};
function loadLang() { try { return localStorage.getItem('dutchLang') || ''; } catch (e) { return ''; } }
function saveLang(l) { try { localStorage.setItem('dutchLang', l); } catch (e) {} }
let lang = loadLang() || 'en';
try { document.documentElement.lang = lang; } catch (e) {}
// Remember a referral code from an invite link (?ref=NAME) until the visitor signs up.
try { const _ref = new URLSearchParams(location.search).get('ref'); if (_ref) localStorage.setItem('dutchRef', _ref.slice(0, 32)); } catch (e) {}
function t(key, params) {
  let s = (TRANSLATIONS[lang] && TRANSLATIONS[lang][key]) || TRANSLATIONS.en[key] || key;
  if (params) for (const k in params) s = s.split('{' + k + '}').join(params[k]);
  return s;
}
function formatLog(entry) {
  if (typeof entry === 'string') return escapeHtml(entry); // backward-compat with any old string entries
  const set = LOGT[lang] || LOGT.en;
  let tmpl = set[entry.code] || LOGT.en[entry.code] || entry.code;
  const rset = REASONS[lang] || REASONS.en;
  const rep = {
    name: escapeHtml(entry.name || ''), card: escapeHtml(entry.card || ''),
    old: escapeHtml(entry.old || ''), target: escapeHtml(entry.target || ''),
    reason: escapeHtml((entry.reason && (rset[entry.reason] || entry.reason)) || ''),
  };
  for (const k in rep) tmpl = tmpl.split('{' + k + '}').join(rep[k]);
  return tmpl;
}
function setLanguage(code) {
  lang = code;
  saveLang(code);
  try { document.documentElement.lang = code; } catch (e) {}  // a11y: correct pronunciation
  const prof = loadProfile();
  if (prof && prof.userId) sendMsg({ type: 'setLang', lang: code });
  render();
}
function showLanguageModal(firstTime) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const box = el(`<div class="overlay" style="z-index:100;"><div class="overlay-box">
    <h2>${t('chooseLanguage')}</h2>
    <div class="lang-grid"></div>
  </div></div>`);
  const grid = box.querySelector('.lang-grid');
  LANGS.forEach((L) => {
    const b = el(`<button class="lang-btn ${L.code === lang ? 'on' : ''}">${L.name}</button>`);
    b.onclick = () => { setLanguage(L.code); root.innerHTML = ''; };
    grid.appendChild(b);
  });
  root.appendChild(box);
}

/* ---------- Sound effects (synthesized, no assets) ---------- */
const sound = {
  ctx: null,
  enabled: (() => { try { return localStorage.getItem('dutchSound') !== 'off'; } catch (e) { return true; } })(),
  unlock() {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {}
  },
  setEnabled(on) { this.enabled = on; try { localStorage.setItem('dutchSound', on ? 'on' : 'off'); } catch (e) {} },
  tone(freq, dur, type, vol, when) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + (when || 0);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.18, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  },
  play(name) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    switch (name) {
      case 'flip': this.tone(300, 0.12, 'triangle', 0.16); this.tone(190, 0.13, 'sine', 0.1, 0.03); break;
      case 'swap': this.tone(440, 0.09, 'triangle', 0.15); this.tone(580, 0.1, 'triangle', 0.13, 0.06); break;
      case 'match': this.tone(523, 0.12, 'sine', 0.2); this.tone(784, 0.18, 'sine', 0.2, 0.1); break;
      case 'wrong': this.tone(160, 0.24, 'sawtooth', 0.14); break;
      case 'dutch': this.tone(330, 0.16, 'square', 0.14); this.tone(247, 0.32, 'square', 0.14, 0.13); break;
      case 'turn': this.tone(660, 0.11, 'sine', 0.17); this.tone(880, 0.14, 'sine', 0.15, 0.09); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.24, 'sine', 0.2, i * 0.11)); break;
    }
  },
};
document.addEventListener('pointerdown', () => sound.unlock(), { passive: true });

// a11y: make a clickable non-button element keyboard-operable (Enter/Space).
function makeKeyActivatable(node, handler) {
  node.setAttribute('role', 'button');
  node.setAttribute('tabindex', '0');
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(); }
  });
}

// a11y: Escape closes the top-most open overlay.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (typeof tutorialOpen !== 'undefined' && tutorialOpen) { closeTutorial(); return; }
  const modal = document.getElementById('modal-root');
  if (modal && modal.innerHTML) { modal.innerHTML = ''; return; }
  if (chatOpen || friendsPanelOpen || leaderboardOpen) {
    chatOpen = false; friendsPanelOpen = false; leaderboardOpen = false;
    refreshFriendsPanel();
    return;
  }
  document.getElementById('emote-picker')?.remove();
});

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);

  ws.onopen = () => {
    wsOpen = true;
    reconnectDelay = 1000;
    const prof = loadProfile();
    if (prof && prof.userId && prof.secret) {
      applyTableFelt(prof.tableFelt || 'classic');   // avoid a felt flash before identity lands
      sendMsg({ type: 'identify', userId: prof.userId, secret: prof.secret });
    }
    const sess = loadSession();
    if (sess && sess.code && sess.token) {
      sendMsg({ type: 'rejoin', code: sess.code, token: sess.token });
    } else {
      render();
    }
  };

  ws.onmessage = (evt) => {
    let data;
    try { data = JSON.parse(evt.data); } catch (e) { return; }
    handleServerMessage(data);
  };

  ws.onclose = () => {
    wsOpen = false;
    render();
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.6, 6000);
  };

  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}

function sendMsg(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function handleServerMessage(data) {
  if (data.type === 'youAre') {
    myId = data.playerId;
    saveSession({ code: data.code, token: data.token });
  } else if (data.type === 'state') {
    const prev = latestState;
    latestState = data.state;
    myId = latestState.youId;
    if (latestState.phase !== 'reveal') lastRankedUpdate = null;  // stale after a new round starts
    swapArmed = false;
    detectSwapReveal(latestState);
    detectMatchReveal(latestState);
    detectFlip(latestState);
    detectPowers(latestState);
    detectYourTurn(latestState);
    updateTimers(latestState);
    // One-shot celebrations (fired outside render so they aren't re-triggered)
    if (latestState.finalRound && (!prev || !prev.finalRound) && latestState.dutchCallerId) {
      flashDutch(nameOf(latestState, latestState.dutchCallerId));
    }
    if (prev && prev.phase === 'lobby' && latestState.phase !== 'lobby' && window.track) {
      track('game_started', { players: (latestState.players || []).length, ranked: !!latestState.ranked });
    }
    if (latestState.phase === 'reveal' && (!prev || prev.phase !== 'reveal')) {
      if (window.track) track('round_finished', { players: (latestState.players || []).length });
      launchConfetti();
    }
  } else if (data.type === 'privateReveal') {
    showRevealModal(data);
  } else if (data.type === 'identity') {
    const prof = loadProfile() || {};
    saveProfile({ userId: data.userId, secret: data.secret || prof.secret, username: data.username, email: data.email || null,
                  cardBack: data.cardBack || 'classic', tableFelt: data.tableFelt || 'classic', emblem: data.emblem || 'default',
                  streak: data.streak || 0 });
    applyTableFelt(data.tableFelt || 'classic');
    if (data.lang && data.lang !== lang) { lang = data.lang; saveLang(data.lang); }
    try { localStorage.removeItem('dutchRef'); } catch (e) {}  // referral consumed / no longer needed
    if (data.recoveryCode) { showRecoveryModal(data.recoveryCode); if (window.track) track('account_created'); }
    if (friendsPanelOpen || lockerOpen) refreshFriendsPanel(true);   // reflect signed-in state / cosmetics
  } else if (data.type === 'identityFailed') {
    // Stored session is no longer valid (expired, logged out elsewhere, or data reset).
    clearProfile();
    if (friendsPanelOpen || lockerOpen) refreshFriendsPanel(true);
  } else if (data.type === 'loggedOut') {
    clearProfile();
    if (friendsPanelOpen || lockerOpen) refreshFriendsPanel(true);
  } else if (data.type === 'emote') {
    popEmote(data.playerId, data.emoji);
    return;
  } else if (data.type === 'chat') {
    chatLog.push({ playerId: data.playerId, name: data.name, text: data.text, mine: data.playerId === myId });
    if (chatLog.length > 100) chatLog.shift();
    if (chatOpen) { refreshFriendsPanel(true); scrollChatToBottom(); }
    else { chatUnread++; if (data.playerId !== myId) showToast(`${data.name}: ${data.text}`); render(); }
    return;
  } else if (data.type === 'leftRoom') {
    clearSession();
    latestState = null;
    friendsPanelOpen = false;
    leaderboardOpen = false;
  } else if (data.type === 'emailUpdated') {
    const prof = loadProfile();
    if (prof) { prof.email = data.email || null; saveProfile(prof); }
    if (friendsPanelOpen) refreshFriendsPanel(true);
  } else if (data.type === 'statsUpdate') {
    showToast(data.won ? t('youWon', { n: data.stats.wins }) : t('gameRecorded', { n: data.stats.games }));
    const prof = loadProfile();
    if (prof && data.stats && typeof data.stats.streak === 'number') {
      const advanced = data.stats.streak > (prof.streak || 0);
      prof.streak = data.stats.streak;
      saveProfile(prof);
      if (advanced && data.stats.streak >= 2) showToast(t('streakToast', { n: data.stats.streak }), false, 'flame');
    }
  } else if (data.type === 'rankedUpdate') {
    lastRankedUpdate = { rating: data.rating, delta: data.delta, won: data.won };
    const sign = data.delta > 0 ? '+' : '';
    showToast(t('ratingToast', { rating: data.rating, delta: sign + data.delta }));
  } else if (data.type === 'publicRooms') {
    publicRooms = data.rooms || [];
    liveActivity = { playing: data.playing || 0, games: data.games || 0 };
    // Refresh the landing, but not while a drawer is open over it — re-rendering
    // would rebuild (and interrupt) the panel the user is interacting with.
    if (!latestState && !leaderboardOpen && !lockerOpen && !friendsPanelOpen && !chatOpen) render();
    return;
  } else if (data.type === 'leaderboard') {
    leaderboardData = data;
    if (leaderboardOpen || lockerOpen) refreshFriendsPanel(true);   // both drawers read this
  } else if (data.type === 'profile') {
    renderProfileModal(data);
    return;
  } else if (data.type === 'friendsUpdate') {
    friendsState = { friends: data.friends, incoming: data.incoming, outgoing: data.outgoing };
    if (friendsPanelOpen) refreshFriendsPanel(true);
  } else if (data.type === 'referralJoined') {
    showToast(t('referralJoined', { n: data.count }), false, 'user-plus');
    return;
  } else if (data.type === 'welcomeReward') {
    showToast(t('welcomeRewardMsg'), false, 'gift');
    return;
  } else if (data.type === 'cosmetic') {
    const prof = loadProfile();
    if (data.kind === 'tableFelt') {
      if (prof) { prof.tableFelt = data.id; saveProfile(prof); }
      applyTableFelt(data.id);
      showToast(t('backEquipped', { name: t('felt_' + data.id) }), false, 'palette');
    } else if (data.kind === 'emblem') {
      if (prof) { prof.emblem = data.id; saveProfile(prof); }
      showToast(t('backEquipped', { name: t('em_' + data.id) }), false, 'palette');
    } else {
      if (prof) { prof.cardBack = data.id; saveProfile(prof); }
      showToast(t('backEquipped', { name: t('back_' + data.id) }), false, 'palette');
    }
    if (lockerOpen) refreshFriendsPanel(true);
    return;
  } else if (data.type === 'achievements') {
    (data.earned || []).forEach((code) => {
      showToast(`${t('achUnlocked')}: ${achName(code)}`, false, ACHIEVEMENTS[code] || 'award');
    });
    return;
  } else if (data.type === 'infoMsg') {
    showToast(data.message, false);
  } else if (data.type === 'gameInvite') {
    showInviteToast(data.fromUsername, data.code);
  } else if (data.type === 'errorMsg') {
    if (/reconnect|no longer exists/i.test(data.message)) clearSession();
    showToast(data.message, true);
  }
  render();
}

/* ---------- Utilities ---------- */

const AVATAR_COLORS = ['#5AB0FF', '#FF7A5C', '#33D6BE', '#F2A65A', '#8FA1FF', '#FF68AE', '#FFC54D', '#E59B5A'];

function avatarColor(playerId, state) {
  const idx = state.players.findIndex((p) => p.id === playerId);
  return AVATAR_COLORS[(idx >= 0 ? idx : 0) % AVATAR_COLORS.length];
}

function initials(name) {
  return (name || '?').trim().charAt(0).toUpperCase();
}

function nameOf(state, id) {
  const p = state.players.find((p) => p.id === id);
  return p ? p.name : '?';
}

function el(html) {
  const div = document.createElement('div');
  div.innerHTML = html.trim();
  return div.firstElementChild;
}

/* ---------- Line icons (Lucide-style: 24x24, 2px stroke, currentColor) ---------- */
const ICONS = {
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  'volume-x': '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2Z"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/>',
  swords: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/><path d="M14.5 6.5 18 3h3v3l-3.5 3.5"/><path d="m5 14 4 4"/><path d="m7 17-3 3"/><path d="m3 19 2 2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5Z"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98"/><path d="m15.41 6.51-6.82 3.98"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11"/>',
  star: '<path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01Z"/>',
  crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7Z"/><path d="M5 20h14"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/>',
  medal: '<path d="M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15"/><path d="M11 12 5.12 2.2"/><path d="m13 12 5.88-9.8"/><path d="M8 7h8"/><circle cx="12" cy="17" r="5"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  paw: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.05Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  spade: '<path d="M5 9c-1.5 1.5-3 3.2-3 5.5A5.5 5.5 0 0 0 7.5 20c1.8 0 3-.5 4.5-2 1.5 1.5 2.7 2 4.5 2a5.5 5.5 0 0 0 5.5-5.5c0-2.3-1.5-4-3-5.5l-7-7Z"/><path d="M12 18v4"/>',
  feather: '<path d="M12.67 19a2 2 0 0 0 1.42-.59l6.15-6.17a6 6 0 0 0-8.49-8.49L5.59 9.91A2 2 0 0 0 5 11.33V18a1 1 0 0 0 1 1Z"/><path d="M16 8 2 22"/><path d="M17.5 15H9"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3Z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  sparkles: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0Z"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3Z"/><circle cx="12" cy="13" r="3"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
};
function ico(name, cls) {
  const p = ICONS[name];
  if (!p) return '';
  return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${p}</svg>`;
}
const BRAND_MARK = '<span class="brand-mark" aria-hidden="true">&spades;</span>';

// Count a number up (or down) inside node, then settle. flash: 'up' | 'down' | null.
const prefersReducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
function countUp(node, from, to, opts) {
  if (!node) return;
  const o = opts || {};
  const fmt = o.format || ((n) => String(n));
  node.classList.add('score-num');
  if (o.flash) node.classList.add(o.flash === 'up' ? 'flash-up' : 'flash-down');
  const settle = () => { node.textContent = fmt(to); setTimeout(() => node.classList.remove('flash-up', 'flash-down'), 450); };
  if (from === to || prefersReducedMotion()) { settle(); return; }
  const dur = Math.min(900, 300 + Math.abs(to - from) * 12);
  const delay = o.delay || 0;
  node.textContent = fmt(from);
  setTimeout(() => {
    const t0 = performance.now();
    (function step(now) {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      node.textContent = fmt(Math.round(from + (to - from) * e));
      if (k < 1) requestAnimationFrame(step); else settle();
    })(t0);
  }, delay);
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

// Glicko rating -> visible rank tier (only for players who've played ranked).
const RANK_TIERS = [
  { min: 2000, key: 'tierMaster', cls: 'master', icon: 'crown' },
  { min: 1850, key: 'tierDiamond', cls: 'diamond', icon: 'gem' },
  { min: 1700, key: 'tierPlatinum', cls: 'platinum', icon: 'shield' },
  { min: 1550, key: 'tierGold', cls: 'gold', icon: 'medal' },
  { min: 1400, key: 'tierSilver', cls: 'silver', icon: 'medal' },
  { min: -Infinity, key: 'tierBronze', cls: 'bronze', icon: 'medal' },
];
function tierBadge(rating) {
  if (rating == null) return '';
  const tier = RANK_TIERS.find((x) => rating >= x.min);
  return `<span class="tier-badge ${tier.cls}">${ico(tier.icon)} ${escapeHtml(t(tier.key))}</span>`;
}

// Unlockable card-back skins. `unlock(stats, achCount)` mirrors the server's
// gate in server.py; `req` is an i18n key describing how to earn it. Order is
// the display order in the picker.
// unlock(stats, ach) — `ach` is the array of earned achievement codes.
const CARD_BACKS = [
  { id: 'classic', unlock: () => true,                    req: 'backReqDefault' },
  { id: 'welcome', unlock: (s, ach) => ach.includes('welcomed'), req: 'backReqWelcome' },
  { id: 'crimson', unlock: (s) => (s.wins || 0) >= 1,      req: 'backReqCrimson' },
  { id: 'emerald', unlock: (s) => (s.games || 0) >= 10,    req: 'backReqEmerald' },
  { id: 'amber',   unlock: (s) => (s.referrals || 0) >= 1, req: 'backReqAmber' },
  { id: 'royal',   unlock: (s, ach) => ach.length >= 5,    req: 'backReqRoyal' },
  { id: 'noir',    unlock: (s) => (s.rating || 0) >= 1700, req: 'backReqNoir' },
  { id: 'ocean',   unlock: (s) => (s.games || 0) >= 25,    req: 'backReqOcean' },
  { id: 'rose',    unlock: (s) => (s.wins || 0) >= 5,      req: 'backReqRose' },
  { id: 'sunset',  unlock: (s) => (s.wins || 0) >= 25,     req: 'backReqSunset' },
  { id: 'frost',   unlock: (s) => (s.referrals || 0) >= 3, req: 'backReqFrost' },
  { id: 'orchid',  unlock: (s, ach) => ach.length >= 10,   req: 'backReqOrchid' },
  { id: 'aurora',  unlock: (s) => (s.rating || 0) >= 2000, req: 'backReqAurora' },
];

// Table-felt themes — recolor your table, for your view only (mirrors TABLE_FELTS
// in server.py). Applied as a felt-<id> class on <html>.
const TABLE_FELTS = [
  { id: 'classic',  unlock: () => true,                    req: 'feltReqDefault' },
  { id: 'midnight', unlock: (s) => (s.games || 0) >= 5,     req: 'feltReqMidnight' },
  { id: 'slate',    unlock: (s) => (s.games || 0) >= 20,    req: 'feltReqSlate' },
  { id: 'crimson',  unlock: (s) => (s.wins || 0) >= 3,      req: 'feltReqCrimson' },
  { id: 'royal',    unlock: (s, ach) => ach.length >= 3,    req: 'feltReqRoyal' },
  { id: 'sunrise',  unlock: (s) => (s.rating || 0) >= 1550, req: 'feltReqSunrise' },
];

function applyTableFelt(id) {
  const ok = TABLE_FELTS.some((f) => f.id === id) ? id : 'classic';
  const root = document.documentElement;
  [...root.classList].forEach((c) => { if (c.startsWith('felt-')) root.classList.remove(c); });
  root.classList.add('felt-' + ok);
}

// Player emblems: a line icon shown in your avatar to everyone at the table
// ('default' keeps your name initial). Ids mirror EMBLEMS in server.py and must not change.
const EMBLEM_ICON = {
  default: '', clover: 'leaf', gift: 'gift', star: 'star', fox: 'paw', joker: 'spade', crown: 'crown', dragon: 'flame',
};
function fillAvatar(a, emblem, name) {
  const icon = emblem && emblem !== 'default' ? EMBLEM_ICON[emblem] : '';
  if (icon) { a.innerHTML = ico(icon); a.classList.add('has-emblem'); }
  else a.textContent = initials(name);
}
const EMBLEMS = [
  { id: 'default', unlock: () => true,                    req: 'emReqDefault' },
  { id: 'clover',  unlock: (s) => (s.games || 0) >= 3,     req: 'emReqClover' },
  { id: 'gift',    unlock: (s) => (s.referrals || 0) >= 1, req: 'emReqGift' },
  { id: 'star',    unlock: (s) => (s.wins || 0) >= 3,      req: 'emReqStar' },
  { id: 'fox',     unlock: (s) => (s.games || 0) >= 15,    req: 'emReqFox' },
  { id: 'joker',   unlock: (s, ach) => ach.length >= 5,    req: 'emReqJoker' },
  { id: 'crown',   unlock: (s) => (s.rating || 0) >= 1700, req: 'emReqCrown' },
  { id: 'dragon',  unlock: (s) => (s.wins || 0) >= 20,     req: 'emReqDragon' },
];

// Achievement code -> icon; the name comes from t('ach_' + code).
const ACHIEVEMENTS = {
  first_win: 'trophy', red_king: 'crown', perfect_round: 'target', shed3: 'layers', power3: 'zap',
  low_score: 'feather', dutch_win: 'megaphone', ranked_win: 'swords', veteran: 'medal',
  invite_1: 'gift', invite_5: 'user-plus', invite_10: 'sparkles',
  streak_3: 'flame', streak_7: 'rocket', streak_30: 'gem', welcomed: 'hand',
};
function achName(code) { return t('ach_' + code); }
function achDesc(code) { return t('achd_' + code); }

// Ordered catalog for the gallery: how-to-earn text comes from achd_<code>;
// `prog` gives numeric progress toward the countable ones (null = one-off).
const ACHIEVEMENT_LIST = [
  { code: 'first_win',     prog: null },
  { code: 'dutch_win',     prog: null },
  { code: 'low_score',     prog: null },
  { code: 'perfect_round', prog: null },
  { code: 'shed3',         prog: null },
  { code: 'power3',        prog: null },
  { code: 'red_king',      prog: null },
  { code: 'ranked_win',    prog: null },
  { code: 'veteran',       prog: (s) => ({ cur: s.games || 0, max: 25 }) },
  { code: 'streak_3',      prog: (s) => ({ cur: s.best_streak || 0, max: 3 }) },
  { code: 'streak_7',      prog: (s) => ({ cur: s.best_streak || 0, max: 7 }) },
  { code: 'streak_30',     prog: (s) => ({ cur: s.best_streak || 0, max: 30 }) },
  { code: 'invite_1',      prog: (s) => ({ cur: s.referrals || 0, max: 1 }) },
  { code: 'invite_5',      prog: (s) => ({ cur: s.referrals || 0, max: 5 }) },
  { code: 'invite_10',     prog: (s) => ({ cur: s.referrals || 0, max: 10 }) },
  { code: 'welcomed',      prog: null },
];

// Motivate sharing: a personal invite link (?ref=username). New signups
// through it earn the inviter the Recruiter/Ambassador badges.
function inviteFriends() {
  const p = loadProfile();
  if (!p || !p.username) {
    showToast(t('inviteNeedLogin'), true);
    authTab = 'signup'; friendsPanelOpen = true; leaderboardOpen = false; chatOpen = false; lockerOpen = false; refreshFriendsPanel(true);
    return;
  }
  const link = `${location.origin}/?ref=${encodeURIComponent(p.username)}`;
  if (navigator.share) {
    navigator.share({ title: 'Dutch', text: t('shareText'), url: link }).catch(() => {});
  } else {
    navigator.clipboard?.writeText(link).then(() => showToast(t('inviteCopied'))).catch(() => showToast(link));
  }
}

// Localized "3h ago" / "hace 3 h" / "3小时前" from an epoch-seconds timestamp.
function relTime(sec) {
  if (!sec) return '';
  const diff = sec - Date.now() / 1000; // negative for the past
  const abs = Math.abs(diff);
  try {
    const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    if (abs < 60) return rtf.format(Math.round(diff), 'second');
    if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
    if (abs < 2592000) return rtf.format(Math.round(diff / 86400), 'day');
    return rtf.format(Math.round(diff / 2592000), 'month');
  } catch (e) {
    return Math.round(abs / 3600) + 'h';
  }
}

function avatarEl(playerId, state, sizeClass) {
  const p = state.players.find((pl) => pl.id === playerId);
  const a = el(`<div class="avatar ${sizeClass || ''}"></div>`);
  a.style.background = avatarColor(playerId, state);
  fillAvatar(a, p && p.emblem, p ? p.name : '?');
  return a;
}

function cardFront(card, sizeClass) {
  const color = RED_SUITS.includes(card.suit) ? 'red' : 'black';
  const s = SUIT_SYMBOL[card.suit];
  return el(`<div class="card front ${color} ${sizeClass}">
    <span class="corner tl">${card.rank}<br>${s}</span>
    <span class="pip">${s}</span>
    <span class="corner br">${card.rank}<br>${s}</span>
  </div>`);
}

function cardBack(sizeClass, skin) {
  const s = CARD_BACKS.some(b => b.id === skin) ? skin : 'classic';
  return el(`<div class="card back back-${s} ${sizeClass}"></div>`);
}

function cardLabel(card) {
  return card ? `${card.rank}${SUIT_SYMBOL[card.suit]}` : '';
}

function cardEmpty(sizeClass) {
  return el(`<div class="card empty ${sizeClass}"></div>`);
}

function showToast(message, isError, icon) {
  const root = document.getElementById('toast-root');
  const name = icon || (isError ? 'alert' : 'info');
  const t = el(`<div class="toast ${isError ? 'error' : ''}">${ico(name)}<span>${escapeHtml(message)}</span></div>`);
  root.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity 0.3s ease'; }, 2400);
  setTimeout(() => t.remove(), 2800);
}

function showRevealModal(data) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const title = data.context === 'peek' ? t('yourPeek')
    : data.context === 'peekOther' ? t('opponentPeek')
    : t('queensPeek');
  const box = el(`<div class="overlay">
    <div class="overlay-box">
      <h2>${escapeHtml(title)}</h2>
      <div class="big-card-wrap"></div>
      <button class="btn-blue" id="reveal-close-btn">${escapeHtml(t('gotIt'))}</button>
    </div>
  </div>`);
  const wrap = box.querySelector('.big-card-wrap');
  const c = cardFront(data.card, 'size-lg');
  c.classList.add('flip-in');
  wrap.appendChild(c);
  box.querySelector('#reveal-close-btn').onclick = () => { root.innerHTML = ''; };
  root.appendChild(box);
}

/* ---------- Friends ---------- */

function showInviteToast(fromUsername, code) {
  if (latestState && latestState.code === code) return; // already in that room
  const root = document.getElementById('toast-root');
  const toast = el(`<div class="toast invite">
    <span>${escapeHtml(t('invitedYou', { name: fromUsername }))} <strong>${escapeHtml(code)}</strong></span>
    <button class="btn-gold" id="inv-join">${escapeHtml(t('joinBtn'))}</button>
    <button class="btn-ghost" id="inv-close" aria-label="Close">${ico('x')}</button>
  </div>`);
  toast.querySelector('#inv-join').onclick = () => {
    const prof = loadProfile();
    clearSession();
    sendMsg({ type: 'joinRoom', name: (prof && prof.username) || 'Player', code });
    if (window.track) track('room_joined', { via: 'link' });
    toast.remove();
  };
  toast.querySelector('#inv-close').onclick = () => toast.remove();
  root.appendChild(toast);
  setTimeout(() => toast.remove(), 60000);
}

function friendsFab() {
  const incoming = friendsState ? friendsState.incoming.length : 0;
  const fab = el(`<button class="friends-fab" aria-label="${t('friends')}" title="${t('friends')}">${ico('users')}${incoming ? `<span class="fab-badge">${incoming}</span>` : ''}</button>`);
  fab.onclick = () => { friendsPanelOpen = !friendsPanelOpen; leaderboardOpen = false; chatOpen = false; refreshFriendsPanel(); };
  return fab;
}

function chatFab() {
  const fab = el(`<button class="chat-fab" aria-label="${escapeHtml(t('chat'))}" title="${escapeHtml(t('chat'))}">${ico('chat')}${chatUnread ? `<span class="fab-badge">${chatUnread}</span>` : ''}</button>`);
  fab.onclick = () => {
    chatOpen = !chatOpen;
    if (chatOpen) { chatUnread = 0; friendsPanelOpen = false; leaderboardOpen = false; }
    refreshFriendsPanel();
    if (chatOpen) scrollChatToBottom();
  };
  return fab;
}

let mountedPanel = null;   // which drawer is currently in the DOM

// The whole app re-renders constantly (background poll every 5s, game tick every
// 300ms, presence/stats pushes). Those must NOT rebuild the drawer the user is
// scrolling — so we only rebuild when the open panel actually changes, or when a
// caller forces it because the panel's own data changed (equip, chat message,
// leaderboard/friends update). A forced rebuild still preserves scroll position.
function refreshFriendsPanel(force) {
  const root = document.getElementById('panel-root');
  const want = leaderboardOpen ? 'lb' : lockerOpen ? 'locker' : chatOpen ? 'chat' : friendsPanelOpen ? 'friends' : null;
  if (!force && want === mountedPanel) return;   // already showing it — leave it alone
  const prevScroll = root.querySelector('.friends-drawer')?.scrollTop || 0;
  root.innerHTML = '';
  mountedPanel = want;
  let overlay = null;
  if (want === 'lb') overlay = renderLeaderboard();
  else if (want === 'locker') overlay = renderLocker();
  else if (want === 'chat') overlay = renderChat();
  else if (want === 'friends') overlay = renderFriendsPanel();
  if (overlay) {
    root.appendChild(overlay);
    if (prevScroll) {
      const drawer = overlay.querySelector('.friends-drawer');
      if (drawer) drawer.scrollTop = prevScroll;
    }
  }
}

function renderChat() {
  const overlay = el(`<div class="overlay drawer-overlay"></div>`);
  overlay.onclick = (e) => { if (e.target === overlay) { chatOpen = false; refreshFriendsPanel(); } };
  const drawer = el(`<div class="friends-drawer"></div>`);
  overlay.appendChild(drawer);
  const header = el(`<div class="row between"><h2 style="margin:0; font-size:1.25rem;">${ico('chat')} ${t('chat')}</h2><button class="btn-ghost drawer-close" aria-label="Close">${ico('x')}</button></div>`);
  header.querySelector('button').onclick = () => { chatOpen = false; refreshFriendsPanel(); };
  drawer.appendChild(header);

  const list = el(`<div class="chat-list" id="chat-list"></div>`);
  if (!chatLog.length) list.appendChild(el(`<div class="help-text" style="text-align:center;">${t('chatEmpty')}</div>`));
  chatLog.forEach((m) => {
    const row = el(`<div class="chat-msg ${m.mine ? 'mine' : ''}"></div>`);
    if (!m.mine) row.appendChild(el(`<div class="chat-name">${escapeHtml(m.name)}</div>`));
    row.appendChild(el(`<div class="chat-bubble">${escapeHtml(m.text)}</div>`));
    list.appendChild(row);
  });
  drawer.appendChild(list);

  const form = el(`<div class="row" style="margin-top:8px;">
    <input type="text" id="chat-input" class="grow" placeholder="${t('chatPlaceholder')}" maxlength="200" autocomplete="off" />
    <button class="btn-blue" id="chat-send">${t('send')}</button>
  </div>`);
  const send = () => {
    const inp = form.querySelector('#chat-input');
    const text = inp.value.trim();
    if (text) { sendMsg({ type: 'chat', text }); inp.value = ''; inp.focus(); }
  };
  form.querySelector('#chat-send').onclick = send;
  form.querySelector('#chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  drawer.appendChild(form);
  return overlay;
}

function scrollChatToBottom() {
  setTimeout(() => { const l = document.getElementById('chat-list'); if (l) l.scrollTop = l.scrollHeight; }, 20);
}

function showRecoveryModal(code) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const box = el(`<div class="overlay" style="z-index:100;">
    <div class="overlay-box">
      <h2>${escapeHtml(t('saveRecovery'))}</h2>
      <p class="help-text">${escapeHtml(t('recoveryExplain'))}</p>
      <div class="recovery-code" id="rec-code">${escapeHtml(code)}</div>
      <div class="row center" style="gap:10px; margin-top:16px;">
        <button class="btn-ghost" id="rec-copy">${escapeHtml(t('copy'))}</button>
        <button class="btn-gold" id="rec-done">${escapeHtml(t('savedIt'))}</button>
      </div>
    </div>
  </div>`);
  box.querySelector('#rec-copy').onclick = () => navigator.clipboard?.writeText(code).then(() => showToast(t('recoveryCopied')));
  box.querySelector('#rec-done').onclick = () => { root.innerHTML = ''; };
  root.appendChild(box);
}

function profileAvatar(username, emblem) {
  const a = el(`<div class="avatar lg"></div>`);
  let h = 0;
  for (const c of (username || '?')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  a.style.background = AVATAR_COLORS[h % AVATAR_COLORS.length];
  fillAvatar(a, emblem, username);
  return a;
}

function showProfileModal(username) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const box = el(`<div class="overlay" style="z-index:100;"><div class="overlay-box profile-box"><div class="help-text">${escapeHtml(t('loading'))}</div></div></div>`);
  box.onclick = (e) => { if (e.target === box) root.innerHTML = ''; };
  root.appendChild(box);
  sendMsg({ type: 'getProfile', username });
}

function renderProfileModal(p) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const s = p.stats || {};
  const box = el(`<div class="overlay" style="z-index:100;"><div class="overlay-box profile-box"></div></div>`);
  box.onclick = (e) => { if (e.target === box) root.innerHTML = ''; };
  const card = box.querySelector('.overlay-box');

  const head = el(`<div class="profile-head"></div>`);
  head.appendChild(profileAvatar(p.username, p.emblem));
  head.appendChild(el(`<div class="profile-id"><div class="profile-name">${escapeHtml(p.username)}</div>${tierBadge(s.rating)}</div>`));
  card.appendChild(head);

  const rows = [
    [t('statRating'), s.rating == null ? t('unranked') : s.rating],
    ...(s.rank ? [[t('statRank'), '#' + s.rank]] : []),
    [t('statWins'), s.wins || 0],
    [t('statGames'), s.games || 0],
    ...(s.ranked_games ? [[t('statRanked'), `${s.ranked_wins}–${s.ranked_games - s.ranked_wins}`]] : []),
    [t('statBestRound'), s.best_score == null ? '–' : s.best_score],
    [t('statAccuracy'), s.accuracy == null ? '–' : s.accuracy + '%'],
    ...(s.streak ? [[t('statStreak'), s.streak]] : []),
  ];
  const grid = el(`<div class="profile-grid"></div>`);
  rows.forEach(([k, v]) => grid.appendChild(el(`<div class="profile-stat"><span>${escapeHtml(String(k))}</span><strong>${escapeHtml(String(v))}</strong></div>`)));
  card.appendChild(grid);

  card.appendChild(el(`<div class="section-label" style="margin-top:12px;">${escapeHtml(t('achievementsLabel'))}</div>`));
  if (p.achievements && p.achievements.length) {
    const wrap = el(`<div class="ach-list"></div>`);
    p.achievements.forEach((code) => wrap.appendChild(el(`<span class="ach-badge" title="${escapeHtml(achName(code))}">${ico(ACHIEVEMENTS[code] || 'award')} ${escapeHtml(achName(code))}</span>`)));
    card.appendChild(wrap);
  } else {
    card.appendChild(el(`<div class="help-text" style="margin-top:4px;">${escapeHtml(t('noAchievements'))}</div>`));
  }

  const close = el(`<button class="btn-gold" style="margin-top:16px; width:100%;">${escapeHtml(t('closeBtn'))}</button>`);
  close.onclick = () => { root.innerHTML = ''; };
  card.appendChild(close);
  root.appendChild(box);
}

function renderAuthForm() {
  const wrap = el(`<div class="col"></div>`);
  const tabs = el(`<div class="auth-tabs">
    <button class="auth-tab ${authTab === 'login' ? 'on' : ''}" data-tab="login">${escapeHtml(t('login'))}</button>
    <button class="auth-tab ${authTab === 'signup' ? 'on' : ''}" data-tab="signup">${escapeHtml(t('signup'))}</button>
  </div>`);
  tabs.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.onclick = () => { authTab = tab.dataset.tab; refreshFriendsPanel(true); };
  });
  wrap.appendChild(tabs);

  if (authTab === 'recover') {
    wrap.appendChild(el(`<p class="help-text">${escapeHtml(t('recoverIntro'))}</p>`));
    const form = el(`<div class="col">
      <input type="text" id="auth-user" placeholder="${escapeHtml(t('phUsername'))}" maxlength="16" autocomplete="username" />
      <input type="text" id="auth-code" placeholder="${escapeHtml(t('phRecoveryCode'))}" autocomplete="off" />
      <input type="password" id="auth-newpw" placeholder="${escapeHtml(t('phNewPw'))}" autocomplete="new-password" />
      <button class="btn-gold" id="auth-submit">${escapeHtml(t('resetLogin'))}</button>
    </div>`);
    form.querySelector('#auth-submit').onclick = () => {
      const u = form.querySelector('#auth-user').value.trim();
      const c = form.querySelector('#auth-code').value.trim();
      const pw = form.querySelector('#auth-newpw').value;
      if (u && c) sendMsg({ type: 'recover', username: u, code: c, newPassword: pw || undefined });
    };
    wrap.appendChild(form);

    wrap.appendChild(el(`<div class="section-label">${escapeHtml(t('orEmailReset'))}</div>`));
    const emForm = el(`<div class="row">
      <input type="text" id="reset-ident" class="grow" placeholder="${escapeHtml(t('phUserOrEmail'))}" autocomplete="off" />
      <button class="btn-blue" id="reset-send">${escapeHtml(t('send'))}</button>
    </div>`);
    emForm.querySelector('#reset-send').onclick = () => {
      const v = emForm.querySelector('#reset-ident').value.trim();
      if (v) sendMsg({ type: 'requestEmailReset', identifier: v });
    };
    wrap.appendChild(emForm);

    const back = el(`<button class="btn-ghost" style="background:transparent;">${escapeHtml(t('backToLogin'))}</button>`);
    back.onclick = () => { authTab = 'login'; refreshFriendsPanel(true); };
    wrap.appendChild(back);
    return wrap;
  }

  const isSignup = authTab === 'signup';
  wrap.appendChild(el(`<p class="help-text">${escapeHtml(isSignup ? t('signupIntro') : t('loginIntro'))}</p>`));
  const form = el(`<div class="col">
    <input type="text" id="auth-user" placeholder="${escapeHtml(t('phUsernameRules'))}" maxlength="16" autocomplete="username" />
    <input type="password" id="auth-pw" placeholder="${escapeHtml(t('phPassword'))}" autocomplete="${isSignup ? 'new-password' : 'current-password'}" />
    ${isSignup ? `<input type="email" id="auth-email" placeholder="${escapeHtml(t('phEmailOpt'))}" autocomplete="email" />` : ''}
    <button class="btn-gold" id="auth-submit">${escapeHtml(isSignup ? t('createAccount') : t('login'))}</button>
    ${isSignup ? '' : `<button class="btn-ghost" id="auth-forgot" style="background:transparent;">${escapeHtml(t('forgotPw'))}</button>`}
  </div>`);
  form.querySelector('#auth-submit').onclick = () => {
    const u = form.querySelector('#auth-user').value.trim();
    const pw = form.querySelector('#auth-pw').value;
    if (!u || !pw) { showToast(t('enterUserPass'), true); return; }
    const msg = { type: isSignup ? 'signup' : 'login', username: u, password: pw };
    if (isSignup) {
      const em = form.querySelector('#auth-email').value.trim();
      if (em) msg.email = em;
      msg.lang = lang;
      try { const r = localStorage.getItem('dutchRef'); if (r) msg.ref = r; } catch (e) {}
    }
    sendMsg(msg);
  };
  const forgot = form.querySelector('#auth-forgot');
  if (forgot) forgot.onclick = () => { authTab = 'recover'; refreshFriendsPanel(true); };
  form.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') form.querySelector('#auth-submit').click(); });
  });
  wrap.appendChild(form);

  const guest = el(`<button class="btn-ghost" style="background:transparent; margin-top:4px;">${escapeHtml(t('playGuest'))}</button>`);
  guest.onclick = () => { friendsPanelOpen = false; refreshFriendsPanel(); showToast(t('playingGuest')); };
  wrap.appendChild(guest);
  return wrap;
}

function renderFriendsPanel() {
  const prof = loadProfile();
  const overlay = el(`<div class="overlay drawer-overlay"></div>`);
  overlay.onclick = (e) => { if (e.target === overlay) { friendsPanelOpen = false; refreshFriendsPanel(); } };
  const drawer = el(`<div class="friends-drawer"></div>`);
  overlay.appendChild(drawer);

  const header = el(`<div class="row between"><h2 style="margin:0; font-size:1.25rem;">${ico('users')} ${escapeHtml(t('friends'))}</h2><button class="btn-ghost drawer-close" aria-label="Close">${ico('x')}</button></div>`);
  header.querySelector('button').onclick = () => { friendsPanelOpen = false; refreshFriendsPanel(); };
  drawer.appendChild(header);

  if (!prof || !prof.username) {
    drawer.appendChild(renderAuthForm());
    return overlay;
  }

  const signedRow = el(`<div class="row between" style="align-items:center;">
    <div class="help-text">${escapeHtml(t('signedInAs'))} <strong style="color:var(--ink);">${escapeHtml(prof.username)}</strong></div>
    <button class="btn-ghost" style="padding:6px 12px;">${escapeHtml(t('logout'))}</button>
  </div>`);
  signedRow.querySelector('button').onclick = () => {
    const p = loadProfile();
    sendMsg({ type: 'logout', secret: p && p.secret });
    clearProfile();
    refreshFriendsPanel(true);
  };
  drawer.appendChild(signedRow);

  // Email — enables "email me a reset link"
  const emailRow = el(`<div class="row">
    <input type="email" id="acct-email" class="grow" placeholder="${escapeHtml(t('phAddEmail'))}" value="${escapeHtml(prof.email || '')}" autocomplete="email" />
    <button class="btn-ghost" id="acct-email-save" style="padding:8px 12px;">${escapeHtml(t('save'))}</button>
  </div>`);
  emailRow.querySelector('#acct-email-save').onclick = () => {
    sendMsg({ type: 'setEmail', email: emailRow.querySelector('#acct-email').value.trim() });
  };
  drawer.appendChild(emailRow);

  const addForm = el(`<div class="row">
    <input type="text" id="add-friend-input" class="grow" placeholder="${escapeHtml(t('phAddFriend'))}" maxlength="16" autocomplete="off" />
    <button class="btn-blue" id="add-friend-btn">${escapeHtml(t('add'))}</button>
  </div>`);
  addForm.querySelector('#add-friend-btn').onclick = () => {
    const name = addForm.querySelector('#add-friend-input').value.trim();
    if (name) { sendMsg({ type: 'friendRequest', username: name }); addForm.querySelector('#add-friend-input').value = ''; }
  };
  addForm.querySelector('#add-friend-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addForm.querySelector('#add-friend-btn').click();
  });
  drawer.appendChild(addForm);

  const fs = friendsState || { friends: [], incoming: [], outgoing: [] };

  if (fs.incoming.length) {
    drawer.appendChild(el(`<div class="section-label">${escapeHtml(t('requests'))}</div>`));
    fs.incoming.forEach((u) => {
      const row = el(`<div class="friend-row">
        <span class="grow">${escapeHtml(u.username)}</span>
        <button class="btn-gold" style="padding:6px 12px;">${escapeHtml(t('accept'))}</button>
        <button class="btn-ghost" style="padding:6px 10px;" aria-label="Close">${ico('x')}</button>
      </div>`);
      const [acceptBtn, declineBtn] = row.querySelectorAll('button');
      acceptBtn.onclick = () => sendMsg({ type: 'friendRespond', userId: u.id, accept: true });
      declineBtn.onclick = () => sendMsg({ type: 'friendRespond', userId: u.id, accept: false });
      drawer.appendChild(row);
    });
  }

  if (fs.outgoing.length) {
    drawer.appendChild(el(`<div class="section-label">${escapeHtml(t('sentWaiting'))}</div>`));
    fs.outgoing.forEach((u) => {
      const row = el(`<div class="friend-row">
        <span class="grow">${escapeHtml(u.username)}</span>
        <button class="btn-ghost" style="padding:6px 10px;" title="${escapeHtml(t('cancelRequest'))}" aria-label="${escapeHtml(t('cancelRequest'))}">${ico('x')}</button>
      </div>`);
      row.querySelector('button').onclick = () => sendMsg({ type: 'friendRemove', userId: u.id });
      drawer.appendChild(row);
    });
  }

  drawer.appendChild(el(`<div class="section-label">${escapeHtml(t('friendsCount', { n: fs.friends.length }))}</div>`));
  if (!fs.friends.length) {
    drawer.appendChild(el(`<div class="help-text">${escapeHtml(t('noFriends'))}</div>`));
  }
  const canInvite = latestState && latestState.phase === 'lobby';
  fs.friends.forEach((u) => {
    const row = el(`<div class="friend-row">
      <span class="online-dot ${u.online ? '' : 'off'}"></span>
      <span class="grow">${escapeHtml(u.username)}</span>
      ${canInvite && u.online ? `<button class="btn-blue" style="padding:6px 12px;">${escapeHtml(t('invite'))}</button>` : ''}
      <button class="btn-ghost" style="padding:6px 10px;" title="${escapeHtml(t('unfriend'))}" aria-label="${escapeHtml(t('unfriend'))}">${ico('x')}</button>
    </div>`);
    const btns = row.querySelectorAll('button');
    if (canInvite && u.online) {
      btns[0].onclick = () => sendMsg({ type: 'inviteFriend', userId: u.id });
      btns[1].onclick = () => sendMsg({ type: 'friendRemove', userId: u.id });
    } else {
      btns[0].onclick = () => sendMsg({ type: 'friendRemove', userId: u.id });
    }
    drawer.appendChild(row);
  });

  if (canInvite) {
    drawer.appendChild(el(`<div class="help-text">${escapeHtml(t('onlineInvite'))}</div>`));
  }

  return overlay;
}

/* ---------- Tutorial ---------- */

function helpFab() {
  const fab = el(`<button class="help-fab" aria-label="${t('howToPlay')}" title="${t('howToPlay')}">${ico('help')}</button>`);
  fab.onclick = () => openTutorial();
  return fab;
}

function langFab() {
  const fab = el(`<button class="lang-fab" aria-label="${t('language')}" title="${t('language')}">${ico('globe')}</button>`);
  fab.onclick = () => showLanguageModal(false);
  return fab;
}

function soundFab() {
  const fab = el(`<button class="sound-fab" aria-label="${escapeHtml(t('soundTip'))}" title="${escapeHtml(t('soundTip'))}" aria-pressed="${sound.enabled}">${ico(sound.enabled ? 'volume' : 'volume-x')}</button>`);
  fab.onclick = () => {
    sound.setEnabled(!sound.enabled);
    if (sound.enabled) { sound.unlock(); sound.play('turn'); }
    fab.innerHTML = ico(sound.enabled ? 'volume' : 'volume-x'); fab.setAttribute('aria-pressed', String(sound.enabled));
  };
  return fab;
}

/* ---------- Leaderboard ---------- */

function leaderboardFab() {
  const fab = el(`<button class="lb-fab" aria-label="${escapeHtml(t('leaderboardTip'))}" title="${escapeHtml(t('leaderboardTip'))}">${ico('trophy')}</button>`);
  fab.onclick = () => { leaderboardOpen = true; friendsPanelOpen = false; chatOpen = false; leaderboardData = null; sendMsg({ type: 'getLeaderboard' }); refreshFriendsPanel(); };
  return fab;
}

function renderLeaderboardRoot() { refreshFriendsPanel(true); }

/* ---------- Locker (cosmetics) ---------- */

function lockerFab() {
  const fab = el(`<button class="locker-fab" aria-label="${escapeHtml(t('lockerTip'))}" title="${escapeHtml(t('lockerTip'))}">${ico('palette')}</button>`);
  fab.onclick = () => openLocker();
  return fab;
}

function openLocker() {
  lockerOpen = true; leaderboardOpen = false; friendsPanelOpen = false; chatOpen = false;
  // The locker needs stats + achievements to decide what's unlocked; reuse the
  // leaderboard payload and refetch so it's fresh.
  sendMsg({ type: 'getLeaderboard' });
  refreshFriendsPanel();
}

function cosmeticPickerCount(opts, s, ach) {
  const total = opts.length;
  const unlocked = opts.filter((o) => o.unlock(s, ach)).length;
  return { total, unlocked };
}

function renderLocker() {
  const overlay = el(`<div class="overlay drawer-overlay"></div>`);
  overlay.onclick = (e) => { if (e.target === overlay) { lockerOpen = false; refreshFriendsPanel(); } };
  const drawer = el(`<div class="friends-drawer"></div>`);
  overlay.appendChild(drawer);

  const header = el(`<div class="row between"><h2 style="margin:0; font-size:1.25rem;">${ico('palette')} ${escapeHtml(t('lockerTitle'))}</h2><button class="btn-ghost drawer-close" aria-label="Close">${ico('x')}</button></div>`);
  header.querySelector('button').onclick = () => { lockerOpen = false; refreshFriendsPanel(); };
  drawer.appendChild(header);

  const prof = loadProfile();
  if (!prof || !prof.username) {
    drawer.appendChild(el(`<div class="help-text" style="margin-top:8px;">${escapeHtml(t('lockerNeedLogin'))}</div>`));
    const btn = el(`<button class="btn-gold" style="margin-top:12px;">${escapeHtml(t('authCta'))}</button>`);
    btn.onclick = () => { lockerOpen = false; authTab = 'signup'; friendsPanelOpen = true; refreshFriendsPanel(); };
    drawer.appendChild(btn);
    return overlay;
  }
  if (!leaderboardData || !leaderboardData.myStats) {
    drawer.appendChild(el(`<div class="help-text">${escapeHtml(t('loading'))}</div>`));
    return overlay;
  }

  const s = leaderboardData.myStats;
  const ach = leaderboardData.achievements || [];

  const renderPicker = (opts, { kind, nameKey, equipped, preview, label, hint }) => {
    const { total, unlocked } = cosmeticPickerCount(opts, s, ach);
    drawer.appendChild(el(`<div class="section-label" style="margin-top:16px;">${escapeHtml(t(label))} <span class="locker-count">${unlocked}/${total}</span></div>`));
    drawer.appendChild(el(`<div class="help-text" style="margin-bottom:8px;">${escapeHtml(t(hint))}</div>`));
    const grid = el(`<div class="back-picker"></div>`);
    opts.forEach((o) => {
      const isUnlocked = o.unlock(s, ach);
      const isOn = o.id === equipped;
      const cell = el(`<div class="back-option ${isUnlocked ? '' : 'locked'} ${isOn ? 'equipped' : ''}"></div>`);
      cell.appendChild(preview(o.id));
      cell.appendChild(el(`<div class="back-name">${escapeHtml(t(nameKey + o.id))}</div>`));
      if (isOn) cell.appendChild(el(`<div class="back-tag on">${ico('check')} ${escapeHtml(t('backEquippedTag'))}</div>`));
      else if (isUnlocked) cell.appendChild(el(`<div class="back-tag">${escapeHtml(t('backEquip'))}</div>`));
      else cell.appendChild(el(`<div class="back-tag lock">${ico('lock')} ${escapeHtml(t(o.req))}</div>`));
      if (isUnlocked && !isOn) {
        const equip = () => sendMsg({ type: 'setCosmetic', kind, id: o.id });
        cell.classList.add('selectable');
        cell.onclick = equip;
        makeKeyActivatable(cell, equip);
      }
      grid.appendChild(cell);
    });
    drawer.appendChild(grid);
  };

  // Achievements gallery — goals first: every badge, earned or locked, with a
  // progress bar toward the countable ones.
  const earnedSet = new Set(leaderboardData.achievements || []);
  drawer.appendChild(el(`<div class="section-label" style="margin-top:8px;">${escapeHtml(t('achievementsLabel'))} <span class="locker-count">${earnedSet.size}/${ACHIEVEMENT_LIST.length}</span></div>`));
  const achWrap = el(`<div class="ach-gallery"></div>`);
  ACHIEVEMENT_LIST.forEach((a) => {
    const earned = earnedSet.has(a.code);
    const item = el(`<div class="ach-item ${earned ? 'earned' : 'locked'}"></div>`);
    item.appendChild(el(`<div class="ach-ico">${earned ? ico(ACHIEVEMENTS[a.code] || 'award') : ico('lock')}</div>`));
    const body = el(`<div class="ach-body"></div>`);
    body.appendChild(el(`<div class="ach-title">${escapeHtml(achName(a.code))}${earned ? ` <span class="ach-check" aria-label="${escapeHtml(t('backEquippedTag'))}">${ico('check')}</span>` : ''}</div>`));
    body.appendChild(el(`<div class="ach-desc">${escapeHtml(achDesc(a.code))}</div>`));
    if (!earned && a.prog) {
      const p = a.prog(s);
      const pct = Math.min(100, Math.round(100 * p.cur / p.max));
      const bar = el(`<div class="ach-bar"><div class="ach-bar-fill" style="width:${pct}%;"></div></div>`);
      body.appendChild(bar);
      body.appendChild(el(`<div class="ach-prog">${Math.min(p.cur, p.max)}/${p.max}</div>`));
    }
    item.appendChild(body);
    achWrap.appendChild(item);
  });
  drawer.appendChild(achWrap);

  renderPicker(EMBLEMS, {
    kind: 'emblem', nameKey: 'em_', equipped: prof.emblem || 'default',
    label: 'emblemsLabel', hint: 'emblemsHint',
    preview: (id) => {
      const a = el(`<div class="avatar lg emblem-preview"></div>`);
      fillAvatar(a, id, prof.username);
      return a;
    },
  });
  renderPicker(CARD_BACKS, {
    kind: 'cardBack', nameKey: 'back_', equipped: prof.cardBack || 'classic',
    label: 'cardBacksLabel', hint: 'cardBacksHint',
    preview: (id) => cardBack('size-md', id),
  });
  renderPicker(TABLE_FELTS, {
    kind: 'tableFelt', nameKey: 'felt_', equipped: prof.tableFelt || 'classic',
    label: 'tableFeltsLabel', hint: 'tableFeltsHint',
    preview: (id) => el(`<div class="felt-swatch felt-${id}"></div>`),
  });
  return overlay;
}

function renderLeaderboard() {
  const overlay = el(`<div class="overlay drawer-overlay"></div>`);
  overlay.onclick = (e) => { if (e.target === overlay) { leaderboardOpen = false; renderLeaderboardRoot(); } };
  const drawer = el(`<div class="friends-drawer"></div>`);
  overlay.appendChild(drawer);

  const header = el(`<div class="row between"><h2 style="margin:0; font-size:1.25rem;">${ico('trophy')} ${escapeHtml(t('leaderboardTitle'))}</h2><button class="btn-ghost drawer-close" aria-label="Close">${ico('x')}</button></div>`);
  header.querySelector('button').onclick = () => { leaderboardOpen = false; renderLeaderboardRoot(); };
  drawer.appendChild(header);

  if (!leaderboardData) {
    drawer.appendChild(el(`<div class="help-text">${escapeHtml(t('loading'))}</div>`));
    return overlay;
  }

  const board = leaderboardData.board || [];
  if (leaderboardData.myStats && leaderboardData.myUsername) {
    const s = leaderboardData.myStats;
    drawer.appendChild(el(`<div class="my-stats">
      <div class="section-label">${escapeHtml(t('yourStats'))}</div>
      <div class="row wrap" style="gap:14px; margin-top:6px;">
        <span>${escapeHtml(t('statRating'))} <strong>${s.rating == null ? escapeHtml(t('unranked')) : s.rating}</strong> ${tierBadge(s.rating)}</span>
        ${s.ranked_games ? `<span>${escapeHtml(t('statRanked'))} <strong>${s.ranked_wins}–${s.ranked_games - s.ranked_wins}</strong></span>` : ''}
        ${s.rank ? `<span>${escapeHtml(t('statRank'))} <strong>#${s.rank}</strong></span>` : ''}
        <span><strong>${s.wins}</strong> ${escapeHtml(t('statWins'))}</span>
        <span><strong>${s.games}</strong> ${escapeHtml(t('statGames'))}</span>
        ${s.streak ? `<span>${ico('flame')} <strong>${s.streak}</strong> ${escapeHtml(t('statStreak'))}${s.best_streak > s.streak ? ` <span class="hist-players">${escapeHtml(t('statStreakBest', { n: s.best_streak }))}</span>` : ''}</span>` : ''}
        ${s.referrals ? `<span>${ico('gift')} <strong>${s.referrals}</strong> ${escapeHtml(t('statInvited'))}</span>` : ''}
        <span>${escapeHtml(t('statBestRound'))} <strong>${s.best_score == null ? '–' : s.best_score}</strong></span>
        <span>${escapeHtml(t('statAccuracy'))} <strong>${s.accuracy == null ? '–' : s.accuracy + '%'}</strong></span>
      </div>
      <div class="help-text" style="margin-top:8px;">${escapeHtml(t('accuracyExplain'))}</div>
    </div>`));
  } else {
    drawer.appendChild(el(`<div class="help-text">${escapeHtml(t('loginForLb'))}</div>`));
  }

  // Achievements (signed-in players only)
  if (leaderboardData.achievements && leaderboardData.achievements.length) {
    drawer.appendChild(el(`<div class="section-label" style="margin-top:12px;">${escapeHtml(t('achievementsLabel'))}</div>`));
    const wrap = el(`<div class="ach-list"></div>`);
    leaderboardData.achievements.forEach((code) => {
      wrap.appendChild(el(`<span class="ach-badge" title="${escapeHtml(achName(code))}">${ico(ACHIEVEMENTS[code] || 'award')} ${escapeHtml(achName(code))}</span>`));
    });
    drawer.appendChild(wrap);
  }

  // Recent games (signed-in players only)
  if (leaderboardData.history) {
    drawer.appendChild(el(`<div class="section-label" style="margin-top:14px;">${escapeHtml(t('recentGames'))}</div>`));
    if (!leaderboardData.history.length) {
      drawer.appendChild(el(`<div class="help-text">${escapeHtml(t('noHistory'))}</div>`));
    } else {
      const list = el(`<div class="hist-list"></div>`);
      leaderboardData.history.forEach((g) => {
        let right;
        if (g.ranked && g.ratingDelta != null) {
          const d = (g.ratingDelta > 0 ? '+' : '') + g.ratingDelta;
          right = `<span class="hist-delta ${g.ratingDelta >= 0 ? 'up' : 'down'}">${escapeHtml(d)}</span>`;
        } else {
          right = `<span class="hist-players">${g.players}p</span>`;
        }
        const place = g.won ? ico('trophy') : (g.placement ? '#' + g.placement : '');
        const chips = [];
        if (g.accuracy != null) chips.push(`<span title="${escapeHtml(t('statAccuracy'))}">${ico('target')} ${g.accuracy}%</span>`);
        chips.push(`<span title="${escapeHtml(t('histShed'))}">${ico('layers')} ${g.shed || 0}</span>`);
        chips.push(`<span title="${escapeHtml(t('histPowers'))}">${ico('zap')} ${g.powers || 0}</span>`);
        list.appendChild(el(`<div class="hist-item ${g.won ? 'won' : ''}">
          <div class="hist-row">
            <span class="hist-when">${escapeHtml(relTime(g.playedAt))}</span>
            <span class="hist-score">${place} ${g.total} ${escapeHtml(t('ptsUnit'))}</span>
            <span class="hist-right">${right}</span>
          </div>
          <div class="hist-sub">${chips.join('')}</div>
        </div>`));
      });
      drawer.appendChild(list);
    }
  }

  drawer.appendChild(el(`<div class="section-label">${escapeHtml(t('topPlayers'))}</div>`));

  // Tabs: all-time ladder vs a rolling 7-day board.
  const tabs = el(`<div class="lb-tabs">
    <button class="lb-tab ${lbTab === 'all' ? 'on' : ''}" data-tab="all">${escapeHtml(t('lbAllTime'))}</button>
    <button class="lb-tab ${lbTab === 'week' ? 'on' : ''}" data-tab="week">${escapeHtml(t('lbThisWeek'))}</button>
  </div>`);
  tabs.querySelectorAll('.lb-tab').forEach((b) => { b.onclick = () => { lbTab = b.dataset.tab; refreshFriendsPanel(true); }; });
  drawer.appendChild(tabs);

  const mineRow = (username) => leaderboardData.myUsername && username === leaderboardData.myUsername;
  const openRow = (row, username) => { const o = () => showProfileModal(username); row.onclick = o; makeKeyActivatable(row, o); };
  const table = el(`<div class="lb-table"></div>`);

  if (lbTab === 'week') {
    const wk = leaderboardData.weekly || [];
    const mw = leaderboardData.myWeekly;
    if (mw && mw.games) {
      drawer.querySelector('.lb-tabs').insertAdjacentElement('afterend',
        el(`<div class="lb-week-you">${escapeHtml(t('lbWeekYou', { rank: mw.rank, w: mw.wins, g: mw.games }))}</div>`));
    } else if (leaderboardData.myUsername) {
      drawer.querySelector('.lb-tabs').insertAdjacentElement('afterend',
        el(`<div class="lb-week-you dim">${escapeHtml(t('lbWeekUnranked'))}</div>`));
    }
    table.appendChild(el(`<div class="lb-row lb-head"><span class="lb-rank">#</span><span class="grow">${escapeHtml(t('lbPlayer'))}</span><span class="lb-num">${escapeHtml(t('winsCol'))}</span><span class="lb-num">${escapeHtml(t('gamesCol'))}</span></div>`));
    if (!wk.length) {
      table.appendChild(el(`<div class="help-text" style="padding:10px;">${escapeHtml(t('noGamesWeek'))}</div>`));
    }
    wk.forEach((r, i) => {
      const row = el(`<div class="lb-row lb-clickable ${mineRow(r.username) ? 'me' : ''}" title="${escapeHtml(t('viewProfile'))}">
        <span class="lb-rank">${i + 1}</span>
        <span class="grow">${escapeHtml(r.username)}</span>
        <span class="lb-num"><strong>${r.wins}</strong></span>
        <span class="lb-num">${r.games}</span>
      </div>`);
      openRow(row, r.username);
      table.appendChild(row);
    });
  } else {
    table.appendChild(el(`<div class="lb-row lb-head"><span class="lb-rank">#</span><span class="grow">${escapeHtml(t('lbPlayer'))}</span><span class="lb-num lb-rating">${escapeHtml(t('ratingCol'))}</span><span class="lb-num">${escapeHtml(t('recordCol'))}</span></div>`));
    if (!board.length) {
      table.appendChild(el(`<div class="help-text" style="padding:10px;">${escapeHtml(t('noGames'))}</div>`));
    }
    board.forEach((r, i) => {
      const record = r.ranked_games ? `${r.ranked_wins}–${r.ranked_games - r.ranked_wins}` : '–';
      const tier = r.rating == null ? null : RANK_TIERS.find((x) => r.rating >= x.min);
      const ratingCell = tier ? `<span class="tier-badge ${tier.cls}">${ico(tier.icon)} ${r.rating}</span>` : '–';
      const row = el(`<div class="lb-row lb-clickable ${mineRow(r.username) ? 'me' : ''}" title="${escapeHtml(t('viewProfile'))}">
        <span class="lb-rank">${i + 1}</span>
        <span class="grow">${escapeHtml(r.username)}</span>
        <span class="lb-num lb-rating" title="${tier ? escapeHtml(t(tier.key)) : ''}">${ratingCell}</span>
        <span class="lb-num">${record}</span>
      </div>`);
      openRow(row, r.username);
      table.appendChild(row);
    });
  }
  drawer.appendChild(table);
  return overlay;
}

function startPublicRoomsPoll() {
  if (publicRoomsTimer) return;              // already polling
  if (wsOpen) sendMsg({ type: 'getPublicRooms' });
  publicRoomsTimer = setInterval(() => {
    if (!latestState && wsOpen) sendMsg({ type: 'getPublicRooms' });
  }, 5000);
}
function stopPublicRoomsPoll() {
  if (publicRoomsTimer) { clearInterval(publicRoomsTimer); publicRoomsTimer = null; }
}

function openTutorial() {
  tutorialOpen = true;
  tutorialIndex = 0;
  renderTutorialRoot();
}

function closeTutorial() {
  tutorialOpen = false;
  try { localStorage.setItem('dutchTutorialSeen', '1'); } catch (e) {}
  renderTutorialRoot();
}

function tutorialIllus(items, size) {
  const row = el(`<div class="tutorial-illus"></div>`);
  items.forEach((it) => {
    if (it === 'back') { row.appendChild(cardBack(size)); return; }
    if (it.gap) { row.appendChild(el(`<span class="tutorial-arrow">→</span>`)); return; }
    const wrap = el(`<div class="tutorial-card-wrap"></div>`);
    wrap.appendChild(cardFront(it.card, size));
    if (it.tag) wrap.appendChild(el(`<div class="tutorial-tag ${it.tagClass || ''}">${escapeHtml(it.tag)}</div>`));
    row.appendChild(wrap);
  });
  return row;
}

const TUTORIAL_PAGES = [
  {
    titleKey: 'tutTitle1',
    build: () => {
      const box = el(`<div></div>`);
      box.appendChild(tutorialIllus(['back', 'back', 'back', 'back'], 'size-md'));
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody1')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle2',
    build: () => {
      const box = el(`<div></div>`);
      box.appendChild(tutorialIllus([
        { card: { rank: 'K', suit: 'H' }, tag: t('tutTagBest'), tagClass: 'good' },
        { card: { rank: 'A', suit: 'S' }, tag: t('tutTag1') },
        { card: { rank: 'K', suit: 'S' }, tag: t('tutTagWorst'), tagClass: 'bad' },
      ], 'size-md'));
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody2')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle3',
    build: () => {
      const box = el(`<div></div>`);
      const row = el(`<div class="tutorial-illus"></div>`);
      row.appendChild(cardFront({ rank: '3', suit: 'C' }, 'size-md'));
      row.appendChild(cardFront({ rank: '7', suit: 'D' }, 'size-md'));
      row.appendChild(cardBack('size-md'));
      row.appendChild(cardBack('size-md'));
      box.appendChild(row);
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody3')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle4',
    build: () => {
      const box = el(`<div></div>`);
      box.appendChild(tutorialIllus([
        { card: { rank: 'K', suit: 'D' } },
      ], 'size-md'));
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody4')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle5',
    build: () => {
      const box = el(`<div></div>`);
      box.appendChild(tutorialIllus([
        { card: { rank: 'J', suit: 'S' }, tag: t('tutTagSwap') },
        { card: { rank: 'Q', suit: 'H' }, tag: t('tutTagPeek') },
        { card: { rank: 'A', suit: 'C' }, tag: t('tutTagGive') },
      ], 'size-md'));
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody5')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle6',
    build: () => {
      const box = el(`<div></div>`);
      box.appendChild(tutorialIllus([
        { card: { rank: '7', suit: 'H' }, tag: t('tutTagDiscard') },
        { gap: true },
        { card: { rank: '7', suit: 'S' }, tag: t('tutTagYourCard') },
      ], 'size-md'));
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody6')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle7',
    build: () => {
      const box = el(`<div></div>`);
      const chip = el(`<div class="tutorial-illus"><span class="tutorial-dutch-chip">${escapeHtml(t('callDutch'))}</span></div>`);
      box.appendChild(chip);
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody7')}</div>`));
      return box;
    },
  },
  {
    titleKey: 'tutTitle8',
    build: () => {
      const box = el(`<div></div>`);
      box.appendChild(el(`<div class="tutorial-illus" style="font-size:2.4rem;">♠ ♥ ♣ ♦</div>`));
      box.appendChild(el(`<div class="tutorial-body">${t('tutBody8')}</div>`));
      return box;
    },
  },
];

function renderTutorialRoot() {
  const root = document.getElementById('tutorial-root');
  root.innerHTML = '';
  if (!tutorialOpen) return;

  const page = TUTORIAL_PAGES[tutorialIndex];
  const overlay = el(`<div class="overlay tutorial-overlay"></div>`);
  overlay.onclick = (e) => { if (e.target === overlay) closeTutorial(); };

  const box = el(`<div class="tutorial-box"></div>`);
  const skip = el(`<button class="tutorial-skip" title="${escapeHtml(t('tutClose'))}" aria-label="${escapeHtml(t('tutClose'))}">${ico('x')}</button>`);
  skip.onclick = () => closeTutorial();
  box.appendChild(skip);
  box.appendChild(el(`<div class="tutorial-step">${escapeHtml(t('tutStep', { n: tutorialIndex + 1, total: TUTORIAL_PAGES.length }))}</div>`));
  box.appendChild(el(`<div class="tutorial-title">${escapeHtml(t(page.titleKey))}</div>`));
  box.appendChild(page.build());

  const dots = el(`<div class="tutorial-dots"></div>`);
  TUTORIAL_PAGES.forEach((_, i) => {
    const d = el(`<span class="tutorial-dot ${i === tutorialIndex ? 'on' : ''}"></span>`);
    d.onclick = () => { tutorialIndex = i; renderTutorialRoot(); };
    dots.appendChild(d);
  });

  const nav = el(`<div class="tutorial-nav"></div>`);
  const back = el(`<button class="btn-ghost">${escapeHtml(t('tutBack'))}</button>`);
  back.style.visibility = tutorialIndex === 0 ? 'hidden' : 'visible';
  back.onclick = () => { if (tutorialIndex > 0) { tutorialIndex--; renderTutorialRoot(); } };
  nav.appendChild(back);
  nav.appendChild(dots);
  const isLast = tutorialIndex === TUTORIAL_PAGES.length - 1;
  const next = el(`<button class="btn-gold">${escapeHtml(isLast ? t('tutPlay') : t('tutNext'))}</button>`);
  next.onclick = () => { if (isLast) closeTutorial(); else { tutorialIndex++; renderTutorialRoot(); } };
  nav.appendChild(next);
  box.appendChild(nav);

  overlay.appendChild(box);
  root.appendChild(overlay);
}

function detectSwapReveal(state) {
  const ls = state && state.lastSwap;
  if (!ls) { lastSwapSeq = 0; swapInitialized = true; return; }
  if (swapInitialized && ls.seq > lastSwapSeq) {
    const seq = ls.seq;
    sound.play('swap');
    recentSwap = { playerId: ls.playerId, cellIndex: ls.cellIndex, card: ls.card, seq };
    setTimeout(() => {
      if (recentSwap && recentSwap.seq === seq) { recentSwap = null; render(); }
    }, 3500);
  }
  lastSwapSeq = ls.seq;
  swapInitialized = true;
}

function swapReveal(playerId, cellIndex) {
  return (recentSwap && recentSwap.playerId === playerId && recentSwap.cellIndex === cellIndex)
    ? recentSwap.card : null;
}

function detectMatchReveal(state) {
  const lm = state && state.lastMatch;
  if (!lm) { lastMatchSeq = 0; matchInitialized = true; return; }
  if (matchInitialized && lm.seq > lastMatchSeq) {
    const seq = lm.seq;
    if (lm.matched) {
      sound.play('match');
      discardPulse = true;
      setTimeout(() => { discardPulse = false; render(); }, 700);
    } else {
      sound.play('wrong');
      // A wrong match — briefly flash the mis-guessed card in red.
      recentWrong = { playerId: lm.playerId, cellIndex: lm.cellIndex, card: lm.card, seq };
      setTimeout(() => {
        if (recentWrong && recentWrong.seq === seq) { recentWrong = null; render(); }
      }, 2600);
    }
  }
  lastMatchSeq = lm.seq;
  matchInitialized = true;
}

function wrongReveal(playerId, cellIndex) {
  return (recentWrong && recentWrong.playerId === playerId && recentWrong.cellIndex === cellIndex)
    ? recentWrong.card : null;
}

function detectPowers(state) {
  if (!state) return;
  const clearLater = (which, seq) => setTimeout(() => {
    if (which === 'jack' && recentJack && recentJack.seq === seq) recentJack = null;
    else if (which === 'queen' && recentQueen && recentQueen.seq === seq) recentQueen = null;
    else if (which === 'ace' && recentAce && recentAce.seq === seq) recentAce = null;
    else return;
    render();
  }, 3200);

  const lj = state.lastJack;
  if (lj && powersInitialized && lj.seq > lastJackSeq) { recentJack = lj; sound.play('swap'); clearLater('jack', lj.seq); }
  if (lj) lastJackSeq = lj.seq;

  const lq = state.lastQueen;
  if (lq && powersInitialized && lq.seq > lastQueenSeq) { recentQueen = lq; sound.play('turn'); clearLater('queen', lq.seq); }
  if (lq) lastQueenSeq = lq.seq;

  const la = state.lastAce;
  if (la && powersInitialized && la.seq > lastAceSeq) { recentAce = la; sound.play('wrong'); clearLater('ace', la.seq); }
  if (la) lastAceSeq = la.seq;

  powersInitialized = true;
}

// Returns a transient highlight for a grid cell affected by a recent power.
function cellFx(pid, i) {
  if (recentJack && ((recentJack.a.playerId === pid && recentJack.a.cellIndex === i) ||
                     (recentJack.b.playerId === pid && recentJack.b.cellIndex === i))) {
    return { cls: 'fx-jack', badge: ico('swap'), label: 'Swapped' };
  }
  if (recentQueen && recentQueen.playerId === pid && recentQueen.cellIndex === i) {
    return { cls: 'fx-queen', badge: ico('eye'), label: 'Peeked' };
  }
  if (recentAce && recentAce.playerId === pid && recentAce.cellIndex === i) {
    return { cls: 'fx-ace', badge: ico('plus'), label: 'Card given' };
  }
  return null;
}

function applyCellFx(cardEl, pid, i) {
  const fx = cellFx(pid, i);
  if (fx) {
    cardEl.classList.add(fx.cls);
    cardEl.appendChild(el(`<span class="cell-badge ${fx.cls}-badge" title="${fx.label}">${fx.badge}</span>`));
  }
}

function detectYourTurn(state) {
  const mine = state && state.phase === 'playing' && state.currentPlayerId === state.youId
    && (state.turnMode === 'awaitingAction' || state.turnMode === 'endOfTurn');
  if (mine && !prevMyTurn) {
    sound.play('turn');
    if (document.hidden) startTitleFlash();
  }
  if (!mine) stopTitleFlash();
  prevMyTurn = mine;
}

function startTitleFlash() {
  if (titleFlash) return;
  let on = false;
  titleFlash = setInterval(() => { document.title = on ? 'Dutch' : '▶ Your turn!'; on = !on; }, 900);
}
function stopTitleFlash() {
  if (titleFlash) { clearInterval(titleFlash); titleFlash = null; document.title = 'Dutch'; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) stopTitleFlash(); });

function detectFlip(state) {
  const lf = state && state.lastFlip;
  if (!lf) { lastFlipSeq = 0; flipInitialized = true; return; }
  if (flipInitialized && lf.seq > lastFlipSeq) {
    sound.play('flip');
    // let render() paint the new discard first, then fly a card over it
    requestAnimationFrame(() => flyFlip(lf.card));
  }
  lastFlipSeq = lf.seq;
  flipInitialized = true;
}

// Animate a card travelling from the draw pile to the discard pile, flipping face-up.
function flyFlip(card) {
  const root = document.getElementById('fx-root');
  const draw = document.getElementById('draw-slot');
  const disc = document.getElementById('discard-slot');
  if (!root || !draw || !disc) return;
  const from = draw.getBoundingClientRect();
  const to = disc.getBoundingClientRect();
  if (!from.width || !to.width) return;

  // hide the real discard card until the flying one lands, so the reveal feels live
  const discCard = disc.querySelector('.card');
  if (discCard) discCard.style.visibility = 'hidden';

  const color = RED_SUITS.includes(card.suit) ? 'red' : 'black';
  const fly = el(`<div class="fly-card">
    <div class="fly-inner">
      <div class="fly-face card back size-md"></div>
      <div class="fly-face fly-front card front ${color} size-md">
        <span class="corner tl">${card.rank}<br>${SUIT_SYMBOL[card.suit]}</span>
        <span class="pip">${SUIT_SYMBOL[card.suit]}</span>
        <span class="corner br">${card.rank}<br>${SUIT_SYMBOL[card.suit]}</span>
      </div>
    </div>
  </div>`);
  fly.style.left = from.left + 'px';
  fly.style.top = from.top + 'px';
  fly.style.width = from.width + 'px';
  fly.style.height = from.height + 'px';
  root.appendChild(fly);

  const dx = to.left - from.left;
  const dy = to.top - from.top;
  requestAnimationFrame(() => {
    fly.style.transform = `translate(${dx}px, ${dy}px)`;
    fly.querySelector('.fly-inner').style.transform = 'rotateY(180deg)';
  });
  setTimeout(() => {
    fly.remove();
    if (discCard) discCard.style.visibility = '';
  }, 560);
}

/* ---------- Emotes ---------- */

function emoteFab() {
  const fab = el(`<button class="emote-fab" aria-label="React" title="React">${ico('smile')}</button>`);
  fab.onclick = (e) => { e.stopPropagation(); sound.unlock(); toggleEmotePicker(); };
  return fab;
}

function toggleEmotePicker() {
  const root = document.getElementById('fx-root');
  if (!root) return;
  const existing = document.getElementById('emote-picker');
  if (existing) { existing.remove(); return; }
  const p = el(`<div id="emote-picker" class="emote-picker"></div>`);
  ['👍', '😂', '😮', '🎉', '😎', '😢', '🔥', '🤔'].forEach((em) => {
    const b = el(`<button>${em}</button>`);
    b.onclick = () => { sendMsg({ type: 'emote', emoji: em }); p.remove(); };
    p.appendChild(b);
  });
  root.appendChild(p);
  setTimeout(() => document.addEventListener('pointerdown', function h() {
    p.remove(); document.removeEventListener('pointerdown', h);
  }, { once: true }), 0);
}

function popEmote(playerId, emoji) {
  const root = document.getElementById('fx-root');
  if (!root) return;
  const anchor = document.querySelector(`[data-pid="${playerId}"]`);
  let x = window.innerWidth / 2, y = window.innerHeight / 2;
  if (anchor) { const r = anchor.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + 8; }
  const e = el(`<div class="emote-pop">${emoji}</div>`);
  e.style.left = x + 'px';
  e.style.top = y + 'px';
  root.appendChild(e);
  setTimeout(() => e.remove(), 1700);
}

/* ---------- Deal-out animation ---------- */

function maybeDeal(state) {
  if (!state || (state.phase !== 'peeking' && state.phase !== 'playing')) return;
  if (!state.dealSeq || state.dealSeq === dealtSeq) return;
  dealtSeq = state.dealSeq;
  requestAnimationFrame(() => requestAnimationFrame(dealAnimation));
}

function dealAnimation() {
  const root = document.getElementById('fx-root');
  const deck = document.getElementById('draw-slot');
  if (!root || !deck) return;
  const from = deck.getBoundingClientRect();
  if (!from.width) return;
  const cells = [...document.querySelectorAll('.opponents-row .opp-card .row .card, .your-hand .card')];
  cells.forEach((cell, idx) => {
    const to = cell.getBoundingClientRect();
    if (!to.width) return;
    cell.style.visibility = 'hidden';
    const fly = el(`<div class="card back deal-fly"></div>`);
    fly.style.left = from.left + 'px';
    fly.style.top = from.top + 'px';
    fly.style.width = from.width + 'px';
    fly.style.height = from.height + 'px';
    root.appendChild(fly);
    const delay = idx * 55;
    setTimeout(() => {
      fly.style.transform = `translate(${to.left - from.left}px, ${to.top - from.top}px)`;
      fly.style.width = to.width + 'px';
      fly.style.height = to.height + 'px';
    }, delay + 20);
    setTimeout(() => { cell.style.visibility = ''; fly.remove(); }, delay + 430);
  });
}

function updateTimers(state) {
  const bufMine = state && state.phase === 'playing' && state.currentPlayerId === state.youId
    && state.turnMode === 'awaitingAction' && state.actWaitMs > 0 && !state.matcherId;
  bufferUntil = bufMine ? Date.now() + state.actWaitMs : 0;
  matchPauseUntil = (state && state.matcherId) ? Date.now() + state.matchWaitMs : 0;

  const active = () => bufferRemainingMs() > 0 || matchPauseRemainingMs() > 0;
  if (active() && !uiTicker) {
    uiTicker = setInterval(tickCountdowns, 300);
  } else if (!active() && uiTicker) {
    clearInterval(uiTicker); uiTicker = null;
  }
}

// Update only the countdown number while a timer runs, so continuous animations
// stay smooth; do one full re-render when the timer elapses (to re-enable buttons).
function tickCountdowns() {
  const bufR = bufferRemainingMs();
  const matchR = matchPauseRemainingMs();
  if (bufR <= 0 && matchR <= 0) {
    if (uiTicker) { clearInterval(uiTicker); uiTicker = null; }
    render();
    return;
  }
  const bc = document.getElementById('buffer-count');
  if (bc) bc.textContent = Math.ceil(bufR / 1000);
  const mc = document.getElementById('match-count');
  if (mc) mc.textContent = Math.ceil(matchR / 1000);
}

function bufferRemainingMs() { return Math.max(0, bufferUntil - Date.now()); }
function matchPauseRemainingMs() { return Math.max(0, matchPauseUntil - Date.now()); }

function leaveRoom() {
  if (!confirm('Leave this game? You can’t rejoin the same round.')) return;
  sendMsg({ type: 'leaveRoom' });
  clearSession();
  latestState = null;
  friendsPanelOpen = false;
  leaderboardOpen = false;
  recentSwap = null;
  lastSwapSeq = 0;
  render();
}

function leaveBtn(label) {
  const text = label || 'Leave';
  const b = el(`<button class="btn-ghost leave-btn" aria-label="${escapeHtml(text)}">${ico('log-out')}<span class="lbl">${escapeHtml(text)}</span></button>`);
  b.onclick = leaveRoom;
  return b;
}

/* ---------- Celebratory effects (one-shot, in #fx-root) ---------- */

function flashDutch(name) {
  sound.play('dutch');
  const root = document.getElementById('fx-root');
  if (!root) return;
  const fx = el(`<div class="dutch-flash"><div class="dutch-flash-text">DUTCH!</div><div class="dutch-flash-sub">${escapeHtml(name)} called it</div></div>`);
  root.appendChild(fx);
  setTimeout(() => fx.remove(), 1600);
}

function launchConfetti() {
  sound.play('win');
  const root = document.getElementById('fx-root');
  if (!root || prefersReducedMotion()) return;
  const canvas = el(`<canvas class="confetti-canvas"></canvas>`);
  root.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const W = canvas.width = window.innerWidth;
  const H = canvas.height = window.innerHeight;
  const colors = ['#6F93D6', '#5AB0FF', '#33D6BE', '#FF68AE', '#F2A65A', '#F2F3F0'];
  const N = Math.min(160, Math.floor(W / 5));
  const parts = [];
  for (let i = 0; i < N; i++) {
    parts.push({
      x: Math.random() * W,
      y: -20 - Math.random() * H * 0.5,
      r: 4 + Math.random() * 6,
      c: colors[i % colors.length],
      vx: -1.5 + Math.random() * 3,
      vy: 2 + Math.random() * 3.5,
      rot: Math.random() * Math.PI,
      vr: -0.2 + Math.random() * 0.4,
    });
  }
  const start = performance.now();
  function frame(now) {
    const t = now - start;
    ctx.clearRect(0, 0, W, H);
    parts.forEach((p) => {
      p.x += p.vx; p.y += p.vy; p.vy += 0.03; p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.c;
      ctx.globalAlpha = Math.max(0, 1 - t / 3200);
      ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 0.6);
      ctx.restore();
    });
    if (t < 3200) requestAnimationFrame(frame);
    else canvas.remove();
  }
  requestAnimationFrame(frame);
}

/* ---------- Root render ---------- */

function render() {
  const app = document.getElementById('app');
  app.innerHTML = '';

  if (!wsOpen && !latestState) {
    app.appendChild(el(`<div class="connecting-wrap">Connecting…</div>`));
    refreshFriendsPanel();
    return;
  }
  if (!wsOpen) {
    showToastOnce();
  }

  const onLanding = !latestState;
  const inLobby = latestState && latestState.phase === 'lobby';

  if (onLanding) {
    app.appendChild(renderLanding());
  } else if (inLobby) {
    app.appendChild(renderLobby(latestState));
  } else if (latestState.phase === 'choosePeekCount') {
    app.appendChild(renderChoosePeekCount(latestState));
  } else if (latestState.phase === 'reveal') {
    app.appendChild(renderReveal(latestState));
  } else {
    app.appendChild(renderTable(latestState));
  }

  // One sticky bar: the table's own top bar in game, a plain app bar elsewhere.
  let bar = app.querySelector('.top-bar');
  if (!bar) {
    bar = el(`<header class="app-bar"><div class="brand-mini">${BRAND_MARK}<span class="brand-word">Dutch</span></div></header>`);
    app.prepend(bar);
  }
  const actions = el(`<div class="app-bar-actions"></div>`);
  if (onLanding || inLobby) { actions.appendChild(helpFab()); actions.appendChild(langFab()); }
  actions.appendChild(soundFab());
  actions.appendChild(lockerFab());
  actions.appendChild(leaderboardFab());
  actions.appendChild(friendsFab());
  bar.appendChild(actions);
  if (latestState && latestState.code) { app.appendChild(emoteFab()); app.appendChild(chatFab()); }
  else { document.getElementById('emote-picker')?.remove(); }  // clear a stale picker after leaving a game
  if (onLanding) startPublicRoomsPoll(); else stopPublicRoomsPoll();
  refreshFriendsPanel();

  // First-time players: auto-open the tutorial once on the landing screen.
  // First run: ask language before anything else, then the tutorial.
  if (onLanding && !loadLang() && !langAsked) {
    langAsked = true;
    showLanguageModal(true);
  } else if (onLanding && !autoTutorialDone) {
    autoTutorialDone = true;
    let seen = false;
    try { seen = !!localStorage.getItem('dutchTutorialSeen'); } catch (e) {}
    if (!seen) openTutorial();
  }
  renderTutorialRoot();
  maybeDeal(latestState);
}

let toastedDisconnect = false;
function showToastOnce() {
  if (!toastedDisconnect) { toastedDisconnect = true; showToast('Connection lost. Reconnecting…', true); }
}
window.addEventListener('online', () => {});

/* ---------- Landing ---------- */

function renderLanding() {
  const wrap = el(`<div class="landing-wrap">
    <div class="brand">
      <div class="suits" aria-hidden="true">&spades; &hearts; &clubs; &diams;</div>
      <h1><span class="hl-pill">Dutch</span></h1>
      <div class="tagline">${escapeHtml(t('tagline'))}</div>
      <div class="aka-line">${escapeHtml(t('akaLine'))}</div>
    </div>
    ${liveActivity.playing > 0
      ? `<div class="live-activity"><span class="live-dot"></span>${escapeHtml(t('liveNow', { p: liveActivity.playing, g: liveActivity.games }))}</div>` : ''}
    ${(() => {
      const a = loadProfile();
      let ref = null;
      try { ref = localStorage.getItem('dutchRef'); } catch (e) {}
      return (ref && !(a && a.username))
        ? `<button class="ref-nudge" id="ref-nudge">${ico('gift', 'ico-lg')}<span>${escapeHtml(t('refNudge', { name: ref }))}</span></button>` : '';
    })()}
    ${(() => { const a = loadProfile(); return a && a.username
      ? `<button class="account-cta signed" id="account-cta">${ico('user')} ${escapeHtml(t('signedInAs'))} <strong>${escapeHtml(a.username)}</strong></button>`
      : `<button class="account-cta" id="account-cta"><span class="account-cta-main">${ico('user')} ${escapeHtml(t('authCta'))}</span><span class="account-cta-sub">${escapeHtml(t('authCtaSub'))}</span></button>`; })()}
    ${(() => { const a = loadProfile(); return a && a.username && a.streak > 0
      ? `<div class="streak-chip" title="${escapeHtml(t('streakTip'))}">${ico('flame')} ${escapeHtml(t('streakChip', { n: a.streak }))}</div>` : ''; })()}
    <button class="btn-primary quickplay-btn" id="quick-btn"><span class="qp-main">${ico('zap')} ${escapeHtml(t('quickPlay'))}</span><span class="quickplay-sub">${escapeHtml(t('quickPlaySub'))}</span></button>
    <div class="ranked-cta"><button class="btn-ghost" id="ranked-btn">${ico('swords')} ${escapeHtml(t('ranked1v1'))}</button>
      <button class="btn-ghost" id="locker-btn">${ico('palette')} ${escapeHtml(t('lockerBtn'))}</button>
      <button class="btn-ghost" id="invite-btn">${ico('gift')} ${escapeHtml(t('inviteFriends'))}</button></div>
    ${publicRooms.length ? `<div class="public-games">
      <div class="pg-head">${ico('activity')} ${escapeHtml(t('liveGames'))}</div>
      <div class="pg-list">${publicRooms.map((r) => `
        <div class="pg-row">
          <span class="pg-info">${escapeHtml(r.host)} · ${r.players}/${r.max}</span>
          <button class="btn-ghost pg-join" data-code="${escapeHtml(r.code)}">${escapeHtml(t('joinBtn'))}</button>
        </div>`).join('')}</div>
    </div>` : ''}
    <div class="landing-cards">
      <div class="card-panel">
        <h2>${escapeHtml(t('createTitle'))}</h2>
        <div class="sub">${escapeHtml(t('createSub'))}</div>
        <div class="col">
          <input type="text" id="create-name" placeholder="${escapeHtml(t('yourName'))}" maxlength="20" autocomplete="off" />
          <button class="btn-ghost" id="create-btn">${escapeHtml(t('createGame'))}</button>
        </div>
      </div>
      <div class="card-panel">
        <h2>${escapeHtml(t('joinTitle'))}</h2>
        <div class="sub">${escapeHtml(t('joinSub'))}</div>
        <div class="col">
          <input type="text" id="join-name" placeholder="${escapeHtml(t('yourName'))}" maxlength="20" autocomplete="off" />
          <input type="text" id="join-code" class="code-input" placeholder="${escapeHtml(t('codePlaceholder'))}" maxlength="4" autocomplete="off" />
          <button class="btn-ghost" id="join-btn">${escapeHtml(t('joinGame'))}</button>
        </div>
      </div>
    </div>
    <div class="landing-footer"><a href="/rules.html">${escapeHtml(t('howToPlay'))}</a></div>
  </div>`);

  const prof = loadProfile();
  const savedName = (prof && prof.username) || loadLastName();
  if (savedName) {
    wrap.querySelector('#create-name').value = savedName;
    wrap.querySelector('#join-name').value = savedName;
  }

  // Invite link: /?join=CODE prefills the join form so friends join in one tap.
  const joinCode = new URLSearchParams(location.search).get('join');
  if (joinCode) {
    wrap.querySelector('#join-code').value = joinCode.toUpperCase().slice(0, 4);
    const jn = wrap.querySelector('#join-name');
    setTimeout(() => (savedName ? wrap.querySelector('#join-btn') : jn).focus(), 50);
  }

  wrap.querySelector('#create-btn').onclick = () => {
    const name = wrap.querySelector('#create-name').value.trim();
    if (!name) { showToast(t('enterName'), true); return; }
    saveLastName(name);
    sendMsg({ type: 'createRoom', name });
    if (window.track) track('room_created');
  };
  wrap.querySelector('#invite-btn').onclick = () => inviteFriends();
  wrap.querySelector('#locker-btn').onclick = () => openLocker();
  wrap.querySelector('#quick-btn').onclick = () => {
    const prof = loadProfile();
    const name = wrap.querySelector('#create-name').value.trim() || (prof && prof.username) || loadLastName() || t('quickPlayer');
    saveLastName(name);
    sendMsg({ type: 'quickPlay', name });
    if (window.track) track('quick_play');
  };
  wrap.querySelector('#account-cta').onclick = () => {
    const a = loadProfile();
    authTab = (a && a.username) ? 'login' : 'signup';
    friendsPanelOpen = true; leaderboardOpen = false; chatOpen = false;
    refreshFriendsPanel();
  };
  const refNudge = wrap.querySelector('#ref-nudge');
  if (refNudge) refNudge.onclick = () => {
    authTab = 'signup'; friendsPanelOpen = true; leaderboardOpen = false; chatOpen = false; lockerOpen = false;
    refreshFriendsPanel(true);
  };
  wrap.querySelector('#ranked-btn').onclick = () => {
    const p = loadProfile();
    if (!p || !p.username) {
      showToast(t('rankedNeedLogin'), true);
      friendsPanelOpen = true; leaderboardOpen = false; chatOpen = false; refreshFriendsPanel();
      return;
    }
    saveLastName(p.username);
    sendMsg({ type: 'createRoom', name: p.username, ranked: true });
    if (window.track) track('ranked_start');
  };
  wrap.querySelector('#join-btn').onclick = () => {
    const name = wrap.querySelector('#join-name').value.trim();
    const code = wrap.querySelector('#join-code').value.trim();
    if (!name) { showToast(t('enterName'), true); return; }
    if (!code) { showToast(t('enterCode'), true); return; }
    saveLastName(name);
    sendMsg({ type: 'joinRoom', name, code });
    if (window.track) track('room_joined', { via: 'code' });
  };
  wrap.querySelectorAll('.pg-join').forEach((b) => {
    b.onclick = () => {
      const nameField = wrap.querySelector('#create-name');
      const p = loadProfile();
      const name = (nameField.value || '').trim() || (p && p.username) || loadLastName();
      if (!name) { showToast(t('enterName'), true); nameField.focus(); return; }
      saveLastName(name);
      sendMsg({ type: 'joinRoom', name, code: b.dataset.code });
      if (window.track) track('room_joined', { via: 'public' });
    };
  });
  wrap.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const panel = inp.closest('.card-panel');
        panel.querySelector('button').click();
      }
    });
  });
  return wrap;
}

/* ---------- Game settings (lobby) ---------- */

// Lobby quick-mode presets: each bundles the full house-rules set, so tapping
// one is highlighted as active only when every field matches.
const MODE_PRESETS = [
  { id: 'classic', name: 'mode_classic', tip: 'modeTipClassic', cfg: { cardsPer: 4, bufferSeconds: 2.5, matching: true, turnLimit: 30, powers: 'basic' } },
  { id: 'blitz',   name: 'mode_blitz',   tip: 'modeTipBlitz',   cfg: { cardsPer: 4, bufferSeconds: 1.5, matching: true, turnLimit: 15, powers: 'basic' } },
  { id: 'powers',  name: 'mode_powers',  tip: 'modeTipPowers',  cfg: { cardsPer: 4, bufferSeconds: 2.5, matching: true, turnLimit: 30, powers: 'full' } },
  { id: 'marathon',name: 'mode_marathon',tip: 'modeTipMarathon',cfg: { cardsPer: 6, bufferSeconds: 2.5, matching: true, turnLimit: 45, powers: 'full' } },
];

function renderSettings(state, isHost) {
  const s = state.settings || { cardsPer: 4, bufferSeconds: 2.5, matching: true, turnLimit: 30 };
  if (!isHost) {
    const lim = s.turnLimit ? t('turnLimitVal', { n: s.turnLimit }) : t('noTurnLimit');
    const summary = t('rulesSummary', { cards: s.cardsPer, win: s.bufferSeconds, matching: s.matching ? t('optOn') : t('optOff'), limit: lim });
    const powers = `${t('powerCards')}: ${s.powers === 'full' ? t('powFull') : t('powBasic')}`;
    return el(`<div class="settings-box"><div class="section-label" style="text-align:center;">${t('houseRules')}</div>
      <div class="help-text" style="text-align:center;">${escapeHtml(summary)} · ${escapeHtml(powers)}</div></div>`);
  }
  const box = el(`<div class="settings-box"><div class="section-label" style="text-align:center;">${t('houseRules')}</div></div>`);
  const set = (patch) => sendMsg({ type: 'setSettings', settings: patch });

  const group = (label, options, current, key) => {
    const row = el(`<div class="settings-row"><span class="settings-label">${escapeHtml(label)}</span><div class="seg"></div></div>`);
    const seg = row.querySelector('.seg');
    options.forEach(([val, text]) => {
      const b = el(`<button class="seg-btn ${current === val ? 'on' : ''}">${escapeHtml(text)}</button>`);
      b.onclick = () => set({ [key]: val });
      seg.appendChild(b);
    });
    return row;
  };

  // One-tap mode presets — bundles of the rules below, for quick variety.
  const presetRow = el(`<div class="preset-row"></div>`);
  MODE_PRESETS.forEach((m) => {
    const active = Object.keys(m.cfg).every((k) => s[k] === m.cfg[k]);
    const b = el(`<button class="preset-btn ${active ? 'on' : ''}" title="${escapeHtml(t(m.tip))}">${escapeHtml(t(m.name))}</button>`);
    b.onclick = () => set(m.cfg);
    presetRow.appendChild(b);
  });
  box.appendChild(presetRow);

  const OFF = t('optOff'), ON = t('optOn');
  box.appendChild(group(t('cardsEach'), [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']], s.cardsPer, 'cardsPer'));
  box.appendChild(group(t('matchWindowLbl'), [[0, OFF], [1.5, '1.5s'], [2.5, '2.5s'], [4, '4s']], s.bufferSeconds, 'bufferSeconds'));
  box.appendChild(group(t('matchingLbl'), [[true, ON], [false, OFF]], s.matching, 'matching'));
  box.appendChild(group(t('turnLimitLbl'), [[0, OFF], [15, '15s'], [30, '30s'], [45, '45s']], s.turnLimit, 'turnLimit'));
  box.appendChild(group(t('powerCards'), [['basic', t('powBasic')], ['full', t('powFull')]], s.powers || 'basic', 'powers'));
  return box;
}

/* ---------- Lobby ---------- */

function renderLobby(state) {
  const isHost = state.hostId === state.youId;
  const ranked = !!state.ranked;
  const startHelp = ranked && state.players.length < 2
    ? escapeHtml(t('rankedWaitOpp'))
    : (state.players.length < 2 ? escapeHtml(t('needTwo')) : escapeHtml(t('readyPlayers', { n: state.players.length })));
  const wrap = el(`<div class="lobby-wrap">
    ${ranked ? `<div class="ranked-banner">${ico('swords')} ${escapeHtml(t('rankedTag'))} · <span class="ranked-sub">${escapeHtml(t('rankedRules'))}</span></div>` : ''}
    <div class="room-code-box">
      <div class="label">${escapeHtml(t('roomShare'))}</div>
      <div class="code" id="room-code-text">${escapeHtml(state.code)}</div>
      <div class="copy-hint">${escapeHtml(t('tapCopy'))}</div>
      ${!ranked ? `<div class="invite-share">
        <button class="invite-primary" id="invite-share-btn">${ico('share')} ${escapeHtml(t('inviteFriends'))}</button>
        <div class="invite-quick">
          <a class="invite-app" id="inv-wa" target="_blank" rel="noopener" aria-label="WhatsApp">${ico('chat')}<span class="lbl">WhatsApp</span></a>
          <a class="invite-app" id="inv-tg" target="_blank" rel="noopener" aria-label="Telegram">${ico('send')}<span class="lbl">Telegram</span></a>
          <a class="invite-app" id="inv-x" target="_blank" rel="noopener" aria-label="X">${ico('at')}<span class="lbl">X</span></a>
          <button class="invite-app" id="copy-link-btn">${ico('link')} ${escapeHtml(t('copyLink'))}</button>
        </div>
      </div>` : ''}
    </div>
    <div class="player-chip-list" id="player-chips"></div>
    ${isHost && !ranked ? `<div class="add-bot-box">
      <div class="section-label" style="text-align:center;">${escapeHtml(t('addBotTitle'))}</div>
      <div class="row center wrap" id="bot-buttons"></div>
    </div>` : ''}
    <div id="settings-box"></div>
    <div class="col" style="align-items:center;">
      ${isHost
        ? `<button class="btn-gold" id="start-btn" style="font-size:1.05rem; padding:14px 30px;" ${state.players.length < 2 ? 'disabled' : ''}>${t('startGame')}</button>
           <div class="help-text">${startHelp}</div>`
        : `<div class="help-text">${escapeHtml(t('waitingHost'))}</div>`}
      <div id="lobby-leave" style="margin-top:6px;"></div>
    </div>
  </div>`);
  wrap.querySelector('#lobby-leave').appendChild(leaveBtn(t('leaveRoom')));

  wrap.querySelector('#room-code-text').onclick = () => {
    navigator.clipboard?.writeText(state.code).then(() => showToast(t('roomCodeCopied')));
  };
  if (!ranked) {
    const link = `${location.origin}/?join=${state.code}`;
    const msg = t('inviteMsg');
    const wa = wrap.querySelector('#inv-wa');
    const tg = wrap.querySelector('#inv-tg');
    const x = wrap.querySelector('#inv-x');
    if (wa) wa.href = `https://wa.me/?text=${encodeURIComponent(msg + ' ' + link)}`;
    if (tg) tg.href = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(msg)}`;
    if (x) x.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(msg)}&url=${encodeURIComponent(link)}`;
    wrap.querySelector('#copy-link-btn').onclick = () => {
      navigator.clipboard?.writeText(link).then(() => showToast(t('inviteLinkCopied'))).catch(() => showToast(link));
    };
    wrap.querySelector('#invite-share-btn').onclick = async () => {
      try {
        if (navigator.share) { await navigator.share({ title: 'Dutch', text: msg, url: link }); return; }
      } catch (e) { if (e && e.name === 'AbortError') return; }
      navigator.clipboard?.writeText(link).then(() => showToast(t('inviteLinkCopied'))).catch(() => showToast(link));
    };
  }
  if (!ranked) wrap.querySelector('#settings-box').appendChild(renderSettings(state, isHost));

  const chipList = wrap.querySelector('#player-chips');
  state.players.forEach((p) => {
    const chip = el(`<div class="player-chip ${p.connected ? '' : 'offline'}"></div>`);
    chip.appendChild(avatarEl(p.id, state, 'sm'));
    const label = p.id === state.hostId ? `${p.name} (${t('hostTag')})` : p.name;
    chip.appendChild(document.createTextNode(label + (p.isYou ? ` (${t('youTag')})` : '')));
    if (p.isBot) chip.appendChild(el(`<span class="diff-badge ${p.difficulty}">${difficultyLabel(p.difficulty)}</span>`));
    if (isHost && p.isBot) {
      const rm = el(`<button class="btn-ghost" title="${escapeHtml(t('removeBot'))}" aria-label="${escapeHtml(t('removeBot'))}">${ico('x')}</button>`);
      rm.onclick = () => sendMsg({ type: 'removeBot', botId: p.id });
      chip.appendChild(rm);
    }
    chipList.appendChild(chip);
  });

  if (isHost) {
    const botRow = wrap.querySelector('#bot-buttons');
    if (botRow) {
      const full = state.players.length >= 8;
      [['easy', t('diffEasy')], ['medium', t('diffMedium')], ['hard', t('diffHard')], ['impossible', t('diffImpossible')]].forEach(([diff, label]) => {
        const b = el(`<button class="btn-ghost diff-btn ${diff}">${ico('plus')} ${escapeHtml(label)}</button>`);
        b.disabled = full;
        b.onclick = () => sendMsg({ type: 'addBot', difficulty: diff });
        botRow.appendChild(b);
      });
    }
    wrap.querySelector('#start-btn').onclick = () => sendMsg({ type: 'startGame' });
  }
  return wrap;
}

function difficultyLabel(diff) {
  return { easy: t('diffEasy'), medium: t('diffMed'), hard: t('diffHard'), impossible: t('diffImpossible') }[diff] || diff;
}

/* ---------- Choose peek count ---------- */

function renderChoosePeekCount(state) {
  const isChooser = state.peekChooserId === state.youId;
  const wrap = el(`<div class="lobby-wrap">
    <div class="card-panel" style="max-width:420px; text-align:center;">
      <h2>${isChooser ? escapeHtml(t('choosePeek')) : escapeHtml(t('isChoosing', { name: nameOf(state, state.peekChooserId) }))}</h2>
      <div class="sub">${escapeHtml(t('peekSub', { n: state.cardsPer || 4 }))}</div>
      <div class="row center wrap" id="peek-buttons" style="margin-top:8px;"></div>
    </div>
  </div>`);
  const row = wrap.querySelector('#peek-buttons');
  if (isChooser) {
    for (let n = 0; n <= (state.cardsPer || 4); n++) {
      const b = el(`<button class="btn-blue">${n}</button>`);
      b.onclick = () => sendMsg({ type: 'choosePeekCount', count: n });
      row.appendChild(b);
    }
  } else {
    row.appendChild(el(`<div class="help-text">${escapeHtml(t('hangTight'))}</div>`));
  }
  return wrap;
}

/* ---------- Main table (peeking + playing) ---------- */

function renderTable(state) {
  const me = state.youId;
  const wrap = el(`<div class="game-wrap"></div>`);

  const topBar = el(`<div class="top-bar">
    <div class="brand-mini">${BRAND_MARK}<span class="brand-word">Dutch</span></div>
    <div class="row" style="gap:8px;">
      <div class="room-tag" id="room-tag">${escapeHtml(t('roomTag', { code: state.code }))}</div>
    </div>
  </div>`);
  topBar.querySelector('#room-tag').onclick = () => {
    navigator.clipboard?.writeText(state.code).then(() => showToast(t('roomCodeCopied')));
  };
  topBar.querySelector('.row').appendChild(leaveBtn(t('leave')));
  wrap.appendChild(topBar);

  const banner = turnBannerInfo(state);
  wrap.appendChild(el(`<div class="turn-banner ${banner.mine ? 'your-turn' : ''}">
    <div class="headline">${escapeHtml(banner.headline)}</div>
    ${banner.sub ? `<div class="sub">${escapeHtml(banner.sub)}</div>` : ''}
  </div>`));

  // Opponents
  const oppRow = el(`<div class="opponents-row"></div>`);
  state.players.filter((p) => !p.isYou).forEach((p) => {
    const isActive = p.id === state.currentPlayerId && state.phase === 'playing';
    const isDutch = p.id === state.dutchCallerId;
    const card = el(`<div class="opp-card ${isActive ? 'active' : ''} ${isDutch ? 'dutch' : ''}" data-pid="${p.id}"></div>`);
    const nameRow = el(`<div class="opp-name"></div>`);
    nameRow.appendChild(avatarEl(p.id, state, 'sm'));
    if (p.isBot) nameRow.appendChild(el(`<span class="bot-mark" title="Bot">${ico('bot')}</span>`));
    nameRow.appendChild(document.createTextNode(p.name));
    if (p.account && !p.left) {                     // only real accounts have a viewable profile
      nameRow.classList.add('lb-clickable');
      nameRow.title = t('viewProfile');
      const open = () => showProfileModal(p.name);
      nameRow.onclick = open;
      makeKeyActivatable(nameRow, open);
    }
    card.appendChild(nameRow);
    const tags = el(`<div class="opp-tags"></div>`);
    if (p.left) tags.appendChild(el(`<span class="mini-tag offline">${escapeHtml(t('tagLeft'))}</span>`));
    else if (p.isBot) tags.appendChild(el(`<span class="mini-tag bot ${p.difficulty}">${difficultyLabel(p.difficulty)}</span>`));
    if (isActive) tags.appendChild(el(`<span class="mini-tag turn">${escapeHtml(t('tagTurn'))}</span>`));
    if (isDutch) tags.appendChild(el(`<span class="mini-tag dutch">DUTCH</span>`));
    if (!p.connected && !p.isBot) tags.appendChild(el(`<span class="mini-tag offline">${escapeHtml(t('tagOffline'))}</span>`));
    if (tags.children.length) card.appendChild(tags);

    const cardsRow = el(`<div class="row" style="gap:4px;"></div>`);
    for (let i = 0; i < p.gridSize; i++) {
      const wr = wrongReveal(p.id, i);
      const rc = swapReveal(p.id, i);
      let c;
      if (wr) { c = cardFront(wr, 'size-sm'); c.classList.add('just-wrong'); }
      else if (rc) { c = cardFront(rc, 'size-sm'); c.classList.add('just-swapped'); }
      else c = cardBack('size-sm', p.cardBack);
      const handler = cellClickHandler(state, p.id, i);
      if (handler) { c.classList.add('selectable'); c.onclick = handler; makeKeyActivatable(c, handler); }
      if (isJackChosen(state, p.id, i)) c.classList.add('chosen');
      applyCellFx(c, p.id, i);
      cardsRow.appendChild(c);
    }
    card.appendChild(cardsRow);
    oppRow.appendChild(card);
  });
  wrap.appendChild(oppRow);

  // Table area
  const table = el(`<div class="table-area">
    <div class="pile">
      <div class="pile-label">${escapeHtml(t('drawLbl'))} (${state.drawCount})</div>
      <div id="draw-slot"></div>
    </div>
    <div class="pile">
      <div class="pile-label">${escapeHtml(t('discardLbl'))}</div>
      <div id="discard-slot"></div>
    </div>
  </div>`);
  const myBack = (state.players.find((p) => p.isYou) || {}).cardBack;
  table.querySelector('#draw-slot').appendChild(state.drawCount > 0 ? cardBack('size-md', myBack) : cardEmpty('size-md'));
  const discardCard = state.discardTop ? cardFront(state.discardTop, 'size-md') : cardEmpty('size-md');
  if (discardPulse) discardCard.classList.add('just-matched');
  table.querySelector('#discard-slot').appendChild(discardCard);
  wrap.appendChild(table);

  // Your hand
  const myPlayer = state.players.find((p) => p.isYou);
  const handWrap = el(`<div class="your-hand-wrap" data-pid="${me}"></div>`);
  let handLabel = t('yourHand');
  if (myPlayer && myPlayer.id === state.dutchCallerId) handLabel = t('yourHandDutch');
  handWrap.appendChild(el(`<div class="your-hand-label">${escapeHtml(handLabel)}</div>`));
  const handRow = el(`<div class="your-hand"></div>`);
  const myGridSize = myPlayer ? myPlayer.gridSize : 0;
  for (let i = 0; i < myGridSize; i++) {
    const wr = wrongReveal(me, i);
    const rc = swapReveal(me, i);
    let c;
    if (wr) { c = cardFront(wr, 'size-lg'); c.classList.add('just-wrong'); }
    else if (rc) { c = cardFront(rc, 'size-lg'); c.classList.add('just-swapped'); }
    else c = cardBack('size-lg', myPlayer && myPlayer.cardBack);
    const handler = cellClickHandler(state, me, i);
    if (handler) { c.classList.add('selectable'); c.onclick = handler; makeKeyActivatable(c, handler); }
    if (isJackChosen(state, me, i)) c.classList.add('chosen');
    if (state.matcherId === me) c.classList.add('selectable');
    if (state.phase === 'peeking' && state.peekingPlayerId === me && state.peekedCells.includes(i)) c.classList.add('dimmed');
    applyCellFx(c, me, i);
    handRow.appendChild(c);
  }
  handWrap.appendChild(handRow);
  wrap.appendChild(handWrap);

  // Action bar
  wrap.appendChild(renderActionBar(state));

  // Log
  if (state.log && state.log.length) {
    wrap.appendChild(el(`<div class="log-panel">${state.log.map(formatLog).join('<br/>')}</div>`));
  }

  return wrap;
}

function turnBannerInfo(state) {
  const me = state.youId;
  if (state.matcherId) {
    return state.matcherId === me
      ? { headline: t('matchingPick'), sub: t('playPaused'), mine: true }
      : { headline: t('xMatching', { name: nameOf(state, state.matcherId) }), sub: t('playPausedE'), mine: false };
  }
  if (state.phase === 'peeking') {
    const p = state.peekingPlayerId;
    if (p === me) {
      return { headline: t('yourTurnPeek'), sub: t('lookAtCards', { n: state.peekCount, done: state.peekedCells.length }), mine: true };
    }
    return { headline: t('xPeeking', { name: nameOf(state, p) }), sub: t('everyoneHang'), mine: false };
  }
  if (state.ending || state.turnMode === 'awaitingMatch') {
    return { headline: t('finalMatch'), sub: t('finalMatchSub'), mine: true };
  }
  const cur = state.currentPlayerId;
  // A power matched off-turn is resolved by the matcher, not the current player.
  const powerMode = ['jackSwap', 'queenPeek', 'aceGive', 'peekSelf', 'peekOther'].includes(state.turnMode);
  if (powerMode && state.powerActorId && state.powerActorId !== cur) {
    const pa = state.powerActorId;
    const paMine = pa === me;
    const promptKey = state.turnMode === 'jackSwap' ? (state.jackFirst ? 'jackSecondMsg' : 'jackFirstMsg')
      : state.turnMode === 'queenPeek' ? 'queenPickMsg'
      : state.turnMode === 'peekSelf' ? 'peekSelfMsg'
      : state.turnMode === 'peekOther' ? 'peekOtherMsg' : 'aceChooseMsg';
    return {
      headline: paMine ? t('powerYours') : t('powerOther', { name: nameOf(state, pa) }),
      sub: paMine ? t(promptKey) : '', mine: paMine,
    };
  }
  const mine = cur === me;
  let headline = mine ? t('yourTurn') : t('xTurn', { name: nameOf(state, cur) });
  const subParts = [];
  if (state.finalRound) subParts.push(t('finalRound', { name: nameOf(state, state.dutchCallerId), n: state.finalRoundRemaining }));
  if (state.turnMode === 'jackSwap') subParts.push(mine ? (state.jackFirst ? t('jackSecondMsg') : t('jackFirstMsg')) : t('jackResolving'));
  else if (state.turnMode === 'queenPeek') subParts.push(mine ? t('queenPickMsg') : t('queenResolving'));
  else if (state.turnMode === 'peekSelf') subParts.push(mine ? t('peekSelfMsg') : t('peekResolving'));
  else if (state.turnMode === 'peekOther') subParts.push(mine ? t('peekOtherMsg') : t('peekResolving'));
  else if (state.turnMode === 'aceGive') subParts.push(mine ? t('aceChooseMsg') : t('aceResolving'));
  else if (state.turnMode === 'endOfTurn') subParts.push(mine ? t('endOrDutch') : t('xFinishing', { name: nameOf(state, cur) }));
  return { headline, sub: subParts.join(' · '), mine };
}

function isJackChosen(state, playerId, cellIndex) {
  return state.jackFirst && state.jackFirst.playerId === playerId && state.jackFirst.cellIndex === cellIndex;
}

function cellClickHandler(state, playerId, cellIndex) {
  const me = state.youId;
  // Matching your own card is allowed any time during play, even off-turn.
  if (state.matcherId === me && state.phase === 'playing' && playerId === me) {
    return () => sendMsg({ type: 'matchCard', cellIndex });
  }
  if (state.phase === 'peeking') {
    if (playerId === me && state.peekingPlayerId === me) {
      return () => sendMsg({ type: 'peekCard', cellIndex });
    }
    return null;
  }
  if (state.phase !== 'playing') return null;
  // For a pending power, the actor is the matcher (maybe off-turn); otherwise the current player.
  const powerMode = ['jackSwap', 'queenPeek', 'aceGive', 'peekSelf', 'peekOther'].includes(state.turnMode);
  const actingPlayer = powerMode && state.powerActorId ? state.powerActorId : state.currentPlayerId;
  if (actingPlayer !== me) return null;
  if (state.turnMode === 'awaitingAction') {
    if (swapArmed && playerId === me) {
      return () => { swapArmed = false; sendMsg({ type: 'swapCell', cellIndex }); };
    }
    return null;
  }
  if (state.turnMode === 'jackSwap') {
    return () => sendMsg({ type: 'jackSelect', targetPlayerId: playerId, targetCellIndex: cellIndex });
  }
  if (state.turnMode === 'queenPeek') {
    return () => sendMsg({ type: 'queenSelect', targetPlayerId: playerId, targetCellIndex: cellIndex });
  }
  if (state.turnMode === 'peekSelf') {          // 7/8 — only your own cards
    if (playerId !== me) return null;
    return () => sendMsg({ type: 'peekSelfSelect', cellIndex });
  }
  if (state.turnMode === 'peekOther') {         // 9/10 — only opponents' cards
    if (playerId === me) return null;
    return () => sendMsg({ type: 'peekOtherSelect', targetPlayerId: playerId, targetCellIndex: cellIndex });
  }
  return null;
}

function renderActionBar(state) {
  const me = state.youId;
  const bar = el(`<div class="action-bar"></div>`);

  if (state.phase === 'peeking') {
    if (state.peekingPlayerId !== me) {
      bar.appendChild(el(`<span class="help-text">${escapeHtml(t('waitingForX', { name: nameOf(state, state.peekingPlayerId) }))}</span>`));
      return bar;
    }
    const doneBtn = el(`<button class="btn-gold">${escapeHtml(t('donePeeking'))}</button>`);
    doneBtn.disabled = state.peekedCells.length < state.peekCount;
    doneBtn.onclick = () => sendMsg({ type: 'donePeeking' });
    bar.appendChild(doneBtn);
    return bar;
  }

  // I'm the one matching — pick a card (play is paused for everyone).
  if (state.matcherId === me) {
    const secs = Math.ceil(matchPauseRemainingMs() / 1000);
    bar.appendChild(el(`<span class="help-text">${escapeHtml(t('matchPrompt', { card: cardLabel(state.discardTop) }))}${secs ? ` (<span id="match-count">${secs}</span>s)` : ''}</span>`));
    const cancel = el(`<button class="btn-ghost">${escapeHtml(t('cancel'))}</button>`);
    cancel.onclick = () => sendMsg({ type: 'cancelMatch' });
    bar.appendChild(cancel);
    return bar;
  }

  // Someone else is matching — everyone waits.
  if (state.matcherId) {
    const secs = Math.ceil(matchPauseRemainingMs() / 1000);
    bar.appendChild(el(`<span class="help-text">${escapeHtml(t('xMatchingPaused', { name: nameOf(state, state.matcherId) }))}${secs ? ` (<span id="match-count">${secs}</span>s)` : ''}…</span>`));
    return bar;
  }

  const canMatch = state.matchingEnabled && state.phase === 'playing' && state.discardTop
    && (state.turnMode === 'awaitingAction' || state.turnMode === 'endOfTurn' || state.turnMode === 'awaitingMatch');

  function matchButton() {
    const b = el(`<button class="btn-match">${t('match')}</button>`);
    b.onclick = () => { swapArmed = false; sendMsg({ type: 'claimMatch' }); };
    return b;
  }

  // End-of-round grace: everyone gets a last window to match before the reveal.
  if (state.ending || state.turnMode === 'awaitingMatch') {
    bar.appendChild(el(`<span class="help-text" style="width:100%; text-align:center;">${escapeHtml(t('finalMatchSub'))}</span>`));
    if (canMatch) bar.appendChild(matchButton());
    return bar;
  }

  // A matched power is resolved by its (possibly off-turn) actor; otherwise the current player acts.
  const powerMode = ['jackSwap', 'queenPeek', 'aceGive', 'peekSelf', 'peekOther'].includes(state.turnMode);
  const actingPlayer = powerMode && state.powerActorId ? state.powerActorId : state.currentPlayerId;
  if (actingPlayer !== me) {
    bar.appendChild(el(`<span class="help-text">${escapeHtml(t('waitingForX', { name: nameOf(state, actingPlayer) }))}</span>`));
    if (canMatch) bar.appendChild(matchButton());
    return bar;
  }

  if (state.turnMode === 'awaitingAction') {
    if (swapArmed) {
      const cancel = el(`<button class="btn-ghost">${escapeHtml(t('cancel'))}</button>`);
      cancel.onclick = () => { swapArmed = false; render(); };
      bar.appendChild(el(`<span class="help-text">${escapeHtml(t('clickOwnCard'))}</span>`));
      bar.appendChild(cancel);
      return bar;
    }
    const remaining = bufferRemainingMs();
    const flip = el(`<button class="btn-blue">${t('flip')}</button>`);
    flip.disabled = remaining > 0 || (state.drawCount === 0 && !state.discardTop);
    flip.onclick = () => sendMsg({ type: 'flip' });
    const swap = el(`<button class="btn-blue">${t('swap')}</button>`);
    swap.disabled = remaining > 0 || !state.discardTop;
    swap.onclick = () => { swapArmed = true; render(); };
    bar.appendChild(flip); bar.appendChild(swap);
    if (canMatch) bar.appendChild(matchButton());
    if (remaining > 0) {
      const txt = t('youCanAct', { n: `<span id="buffer-count">${Math.ceil(remaining / 1000)}</span>` });
      bar.appendChild(el(`<span class="help-text" style="width:100%; text-align:center;">${txt}</span>`));
    }
    return bar;
  }

  if (state.turnMode === 'endOfTurn') {
    const endBtn = el(`<button class="btn-gold">${t('endTurn')}</button>`);
    endBtn.onclick = () => sendMsg({ type: 'endTurn' });
    const dutch = el(`<button class="btn-red">${t('callDutch')}</button>`);
    dutch.onclick = () => { sendMsg({ type: 'callDutch' }); if (window.track) track('dutch_called'); };
    bar.appendChild(endBtn); bar.appendChild(dutch);
    if (canMatch) bar.appendChild(matchButton());
    return bar;
  }

  if (state.turnMode === 'jackSwap') {
    bar.appendChild(el(`<span class="help-text">${escapeHtml(state.jackFirst ? t('jackClickSecond') : t('jackClickAny'))}</span>`));
    return bar;
  }
  if (state.turnMode === 'queenPeek') {
    bar.appendChild(el(`<span class="help-text">${escapeHtml(t('queenClickAny'))}</span>`));
    return bar;
  }
  if (state.turnMode === 'peekSelf') {
    bar.appendChild(el(`<span class="help-text">${escapeHtml(t('peekSelfMsg'))}</span>`));
    return bar;
  }
  if (state.turnMode === 'peekOther') {
    bar.appendChild(el(`<span class="help-text">${escapeHtml(t('peekOtherMsg'))}</span>`));
    return bar;
  }
  if (state.turnMode === 'aceGive') {
    state.players.forEach((p) => {
      const b = el(`<button class="btn-blue">${escapeHtml(p.name)}${p.isYou ? ` (${t('youTag')})` : ''}</button>`);
      b.onclick = () => sendMsg({ type: 'aceGiveTo', targetPlayerId: p.id });
      bar.appendChild(b);
    });
    return bar;
  }
  return bar;
}

/* ---------- Reveal ---------- */

// Draw a square, screenshot-friendly result card on a canvas (English text so it
// travels well as a share asset; the surrounding UI stays localized).
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
async function drawResultCard({ won, placement, players, total }) {
  const W = 1080, H = 1080;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await document.fonts.ready; await document.fonts.load('800 150px Sora'); } catch (e) { /* fall back to sans */ }

  // Flat charcoal board with a hairline frame and one denim accent.
  g.fillStyle = '#0C0D11'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#14171F'; roundRect(g, 48, 48, W - 96, H - 96, 44); g.fill();
  g.strokeStyle = '#363E4C'; g.lineWidth = 3; roundRect(g, 48, 48, W - 96, H - 96, 44); g.stroke();
  g.fillStyle = '#6F93D6'; g.fillRect(48 + 44, 48, W - 96 - 88, 10);

  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#606775';
  g.font = '600 50px Inter, Arial, sans-serif';
  g.fillText('♠   ♥   ♣   ♦', W / 2, 170);

  // "Dutch" on a denim pill with a flat lip
  g.font = '800 150px Sora, Inter, Arial, sans-serif';
  const tw = g.measureText('Dutch').width;
  g.fillStyle = '#3A5791'; roundRect(g, W / 2 - tw / 2 - 40, 232, tw + 80, 176, 26); g.fill();
  g.fillStyle = '#6F93D6'; roundRect(g, W / 2 - tw / 2 - 40, 222, tw + 80, 176, 26); g.fill();
  g.fillStyle = '#0C0D11';
  g.fillText('Dutch', W / 2, 314);

  g.fillStyle = '#C6CAD2';
  g.font = '800 64px Sora, Inter, Arial, sans-serif';
  g.fillText(won ? 'I won' : `#${placement} of ${players}`, W / 2, 500);

  g.fillStyle = '#FFC54D';
  g.font = '800 250px Sora, Inter, Arial, sans-serif';
  g.fillText(String(total), W / 2, 680);
  g.fillStyle = '#8E95A2';
  g.font = '600 50px Inter, Arial, sans-serif';
  g.fillText('points', W / 2, 820);

  g.fillStyle = '#F2F3F0';
  g.font = '700 50px Inter, Arial, sans-serif';
  g.fillText('Lowest score wins.', W / 2, 900);

  g.fillStyle = '#93AFE3';
  g.font = '700 46px Inter, Arial, sans-serif';
  g.fillText('Play free at dutchcardgame.com', W / 2, 975);
  return c;
}

async function shareResult(state) {
  const reveal = state.reveal || [];
  const me = reveal.find((r) => r.id === state.youId);
  if (!me) { showToast(t('shareNoResult'), true); return; }
  const minTotal = Math.min(...reveal.map((r) => r.total));
  const won = me.total === minTotal;
  const placement = 1 + reveal.filter((r) => r.total < me.total).length;

  let blob;
  try {
    const canvas = await drawResultCard({ won, placement, players: reveal.length, total: me.total });
    blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  } catch (e) { blob = null; }

  const url = location.origin;
  const text = won ? t('shareWonText', { total: me.total }) : t('sharePlayText');
  const file = blob ? new File([blob], 'dutch-result.png', { type: 'image/png' }) : null;

  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text, url });
      return;
    }
    if (navigator.share) { await navigator.share({ text, url }); return; }
  } catch (e) {
    if (e && e.name === 'AbortError') return;   // user dismissed the share sheet
  }
  // Desktop fallback: download the image and copy the link.
  if (blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dutch-result.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  try { await navigator.clipboard.writeText(url); } catch (e) { /* clipboard may be blocked */ }
  showToast(blob ? t('shareSaved') : t('inviteCopied'));
}

let lastCountedReveal = null;
function renderReveal(state) {
  const isHost = state.hostId === state.youId;
  const reveal = state.reveal || [];
  const minTotal = Math.min(...reveal.map((r) => r.total));
  const myReveal = reveal.find((r) => r.id === state.youId);
  const iWon = !!myReveal && myReveal.total === minTotal;

  const ru = state.ranked && lastRankedUpdate ? lastRankedUpdate : null;
  // Count scores up only the first time this round's results appear.
  const revealKey = `${state.code}:${state.roundsPlayed}`;
  const countReveal = revealKey !== lastCountedReveal;
  lastCountedReveal = revealKey;
  const ruSign = ru && ru.delta > 0 ? '+' : '';
  const wrap = el(`<div class="reveal-wrap">
    <div class="brand" style="margin-bottom:18px;">
      <h1>${escapeHtml(t('roundOver'))}</h1>
      <div class="tagline">${escapeHtml(t('allRevealed'))}</div>
    </div>
    ${ru ? `<div class="rating-change ${ru.delta >= 0 ? 'up' : 'down'}">
      <span class="rating-delta">${ruSign}${ru.delta}</span>
      <span class="rating-new">${escapeHtml(t('ratingCol'))} <span id="rating-new-num">${ru.rating}</span></span>
    </div>` : ''}
    <div id="reveal-rows"></div>
    <div id="series-standings"></div>
    <div class="row center" style="margin-top:20px;">
      ${isHost
        ? `<button class="btn-gold" id="play-again-btn" style="font-size:1.05rem; padding:14px 30px;">${t('playAgain')}</button>
           ${(state.roundsPlayed > 1 && !state.ranked) ? `<button class="btn-ghost" id="new-match-btn" style="padding:14px 22px;">${escapeHtml(t('newMatch'))}</button>` : ''}`
        : `<span class="help-text">${escapeHtml(t('waitingNewRound'))}</span>`}
    </div>
    <div class="row center" style="margin-top:12px;">
      <button class="${iWon ? 'btn-primary share-win' : 'btn-ghost'} btn-ico" id="share-result-btn">${iWon ? ico('share') + ' ' + escapeHtml(t('shareWin')) : ico('camera') + ' ' + escapeHtml(t('shareResult'))}</button>
    </div>
    <div class="row center" style="margin-top:12px;" id="reveal-leave"></div>
  </div>`);
  wrap.querySelector('#reveal-leave').appendChild(leaveBtn(t('leaveRoom')));
  wrap.querySelector('#share-result-btn').onclick = () => shareResult(state);
  if (ru && countReveal) {
    countUp(wrap.querySelector('.rating-delta'), 0, ru.delta, { flash: ru.delta >= 0 ? 'up' : 'down', format: (n) => (n > 0 ? '+' : '') + n, delay: 200 });
    countUp(wrap.querySelector('#rating-new-num'), ru.rating - ru.delta, ru.rating, { delay: 200 });
  }

  // Cumulative match standings once more than one round has been played.
  const series = (state.series || []).slice().sort((a, b) => a.total - b.total);
  if (state.roundsPlayed > 1 && series.length) {
    const lead = series[0].total;
    const box = el(`<div class="series-box"><div class="section-label" style="text-align:center;">${escapeHtml(t('matchStandings', { n: state.roundsPlayed }))}</div></div>`);
    series.forEach((s, i) => {
      const row = el(`<div class="series-row ${s.total === lead ? 'leader' : ''}">
        <span class="series-rank">${i + 1}</span>
        <span class="grow">${escapeHtml(s.name)}${s.id === state.youId ? ` (${t('youTag')})` : ''}</span>
        <span class="series-total">${s.total}</span>
      </div>`);
      if (countReveal) {
        const thisRound = (reveal.find((r) => r.id === s.id) || {}).total || 0;
        countUp(row.querySelector('.series-total'), s.total - thisRound, s.total, { delay: 400 });
      }
      box.appendChild(row);
    });
    wrap.querySelector('#series-standings').appendChild(box);
  }

  const rows = wrap.querySelector('#reveal-rows');
  let flipIdx = 0;
  reveal.forEach((r, ri) => {
    const isWinner = r.total === minTotal;
    const row = el(`<div class="reveal-row ${isWinner ? 'winner' : ''}"></div>`);
    row.style.animationDelay = `${ri * 0.12}s`;
    const nameDiv = el(`<div class="rname"></div>`);
    nameDiv.appendChild(avatarEl(r.id, state, 'sm'));
    nameDiv.appendChild(document.createTextNode(r.name));
    if (isWinner) nameDiv.appendChild(el(`<span class="badge-winner">${ico('trophy')} ${escapeHtml(t('winner'))}</span>`));
    if (r.id === state.dutchCallerId) nameDiv.appendChild(el(`<span class="mini-tag dutch">Dutch</span>`));
    row.appendChild(nameDiv);
    const cardsDiv = el(`<div class="rcards"></div>`);
    r.grid.forEach((c) => {
      const card = cardFront(c, 'size-sm');
      card.classList.add('flip-in');
      card.style.animationDelay = `${0.25 + flipIdx * 0.06}s`;
      flipIdx++;
      cardsDiv.appendChild(card);
    });
    row.appendChild(cardsDiv);
    const tot = el(`<div class="rtotal"><span class="score-num">${r.total}</span> ${escapeHtml(t('ptsUnit'))}</div>`);
    row.appendChild(tot);
    if (countReveal) countUp(tot.firstElementChild, 0, r.total, { delay: 250 + ri * 120 });
    rows.appendChild(row);
  });

  if (isHost) {
    wrap.querySelector('#play-again-btn').onclick = () => sendMsg({ type: 'playAgain' });
    const nm = wrap.querySelector('#new-match-btn');
    if (nm) nm.onclick = () => sendMsg({ type: 'playAgain', reset: true });
  }
  return wrap;
}

/* ---------- Init ---------- */

connect();
render();
