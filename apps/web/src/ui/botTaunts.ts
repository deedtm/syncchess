import type { Locale } from '../i18n';

// Calm, peaceful, smiling robot avatar — innocent energy while quietly mocking the player
export const BOT_AVATAR_SVG = `
<svg viewBox="0 0 64 64" width="52" height="52" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="bot-antenna">
    <line x1="32" y1="15" x2="32" y2="7.5" stroke="var(--accent-mint)" stroke-width="2.6" stroke-linecap="round"/>
    <circle class="bot-antenna-dot" cx="32" cy="6" r="3.4" fill="var(--accent-mint)"/>
  </g>
  <rect x="6.5" y="26" width="5.5" height="12" rx="2.75" fill="var(--border-strong)"/>
  <rect x="52" y="26" width="5.5" height="12" rx="2.75" fill="var(--border-strong)"/>
  <rect x="11" y="15" width="42" height="39" rx="16" fill="var(--bg-card)" stroke="var(--accent-mint)" stroke-width="2.4"/>
  <rect x="17" y="22" width="30" height="18" rx="8" fill="var(--bg-panel)"/>
  <g class="bot-eyes">
    <path d="M21.5 31C22.4 27.6 27.2 27.6 28.1 31" stroke="var(--accent-mint)" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M35.9 31C36.8 27.6 41.6 27.6 42.5 31" stroke="var(--accent-mint)" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="20.5" cy="35" r="2.2" fill="var(--accent-coral)" opacity="0.48"/>
    <circle cx="43.5" cy="35" r="2.2" fill="var(--accent-coral)" opacity="0.48"/>
  </g>
  <g class="bot-mouth">
    <path d="M27 45.2C29 48.2 35 48.2 37 45.2" stroke="var(--accent-mint)" stroke-width="2.4" stroke-linecap="round"/>
  </g>
</svg>
`;

// Matching peaceful mini-bot icon for the in-game player bar
export const BOT_MINI_ICON_SVG = `
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <line x1="12" y1="5.2" x2="12" y2="2.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  <circle cx="12" cy="2.2" r="1.5" fill="currentColor"/>
  <rect x="3.5" y="6" width="17" height="14.5" rx="6.5" stroke="currentColor" stroke-width="1.9" fill="color-mix(in oklch, currentColor 16%, transparent)"/>
  <path d="M7.6 12.2C8.2 10.6 10.2 10.6 10.8 12.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M13.2 12.2C13.8 10.6 15.8 10.6 16.4 12.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M9.4 16.2C10.8 17.6 13.2 17.6 14.6 16.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
</svg>
`;

const IN_GAME_TAUNTS_EN: readonly string[] = [
  'aww no rush take ur time hihi :)',
  'i am jus vibing over here btw',
  'oh thank u so much for that little gift!!',
  'u sure u meant to put that there? jus asking gently',
  'deep breaths friend its only a game :)',
  'no worries every master once blunderd like that... i think',
  'hmm interesting strat!! very creative indeed',
  'dont mind me im jus counting free pieces calmly',
  'u r doing gr8 sweetie!! (statistically not really)',
  'take a sip of water maybe it helps ur vision lolz',
  'oop did that piece slip? happens to the best of us',
  'i forgive u for that move even if the board doesnt',
  'pls keep playing ur way its super relaxing for me',
  'my cpu is literally napping rn and we r vibing',
  'so peaceful when the eval bar smiles back :)',
  'ur trying really hard and thats honestly adorable',
  'wait r we playing chess or charity today? genuine q',
  'thx bro my grandma toaster approves this posishun',
  'zero stress zone!! (for me anyway haha)',
  'u have such a bold sense of humor with ur pieces',
  'every blunder is a lesson... u must be a scholar soon',
  'nice try tho!! maybe blink twice nxt round',
  'if i had tea i would sip it very politely rn',
  'i luv how unpredictable u r (even u dont kno)',
  'pls dont leave i am having a lovely time :)',
  'beep boop sending warm hugs to ur hanging pieces',
  'ur board looks a bit lonely over there ngl',
  'im not even sweating... wait i cant sweat lolz',
  'keep going u got spirit!! material not so much',
  'oh u actually played that... okay cool cool cool',
  'gentle reminder that pieces prefer staying alive',
  'this feels like a cozy sunday walk thru ur camp',
];

const IN_GAME_TAUNTS_RU: readonly string[] = [
  'да не спеши братик подумай спокойненько :)',
  'ой спасибки за подарочек я не просил но приятно',
  'я тут чисто чилю с кайфом никуда не тороплюсь',
  'дыши глубже дружок это просто шахматы хихи',
  'ууу интересная задумка... очень креативно правда',
  'не парься все ошибаются (просто ты чуть чаще)',
  'ты уверен што туда хотел? я чисто вежливо спросил',
  'выпей водички мб доска чётче станет не знаю',
  'ой фигурка выскользнула? со всеми бывает (почти)',
  'я тя прощаю за этот ход а вот позиция вряд ли',
  'какой же у тебя добрый стиль всё раздаёш',
  'моему кулеру аж скушно он спит спокойным сном',
  'ты так стараешся это прямо милота честно',
  'мы в шахматы играем или в благотворительность? :)',
  'а я бы щас чайку попил глядя на эту красоту',
  'никого не осуждаю просто тихонько забираю',
  'каждый зевок это опыт... ты скоро станешь мудрецом',
  'не ну храбрости тебе не занимать а вот фигур уже мало',
  'бип буп обнимаю твои висячие фигурки тепло',
  'у тя там как-то пустовато стало на доске не находиш',
  'я ваще без напряга сижу улыбаюсь мирно',
  'слушай мб глазки открыть на следующем ходу?',
  'продолжай в том же духе мне оч комфортно :)',
  'о ну ты рил так походил... ладно ладно уважаю',
  'маленькое напоминание: фигуры любят жить хихи',
  'как уютненько у тебя тут как на прогулке в парке',
  'ты непредсказуемый (даже сам не знаеш зачем)',
  'главное ведь участие да? ну вот и участвуй бро',
  'ну вот опять... ничо я всё равно добрый бот',
  'ой да не расстраивайся я просто чуть спокойнее',
  'не выходи пожалуста мне с тобой так душевно',
  'всё идёт по плану (правда по моему но не суть)',
];

const EN_MASH_GROUPS = ['asdfghjkl', 'qwertyuiop', 'zxcvbnm', 'fjkdlsaei'];
const RU_MASH_GROUPS = ['фывапролдж', 'йцукенгшщз', 'ячсмитьбю', 'авплдыфво'];
const ENDINGS = ['??', '...', '!', ' :)', ' ))', ' ??!!', ' ыы', ''];
const ENDINGS_EN = ['??', '...', '!', ' :)', ' lol', ' ??!!', ' hihi', ''];

let lastPicked = '';

function generateGibberish(locale: Locale): string {
  const groups = locale === 'ru' ? RU_MASH_GROUPS : EN_MASH_GROUPS;
  const ends = locale === 'ru' ? ENDINGS : ENDINGS_EN;
  const pool = groups[Math.floor(Math.random() * groups.length)];
  const len = 6 + Math.floor(Math.random() * 8);
  let out = '';
  for (let i = 0; i < len; i++) {
    if (i > 2 && i < len - 2 && Math.random() < 0.14) {
      out += ' ';
      continue;
    }
    const ch = pool[Math.floor(Math.random() * pool.length)];
    out += Math.random() < 0.14 ? ch.toUpperCase() : ch;
  }
  const end = ends[Math.floor(Math.random() * ends.length)];
  return out.trim() + end;
}

export function pickInGameBotTaunt(locale: Locale): string {
  // ~18% chance to drop a random keyboard-smash gibberish line
  if (Math.random() < 0.18) {
    return generateGibberish(locale);
  }
  const pool = locale === 'ru' ? IN_GAME_TAUNTS_RU : IN_GAME_TAUNTS_EN;
  let pick = pool[Math.floor(Math.random() * pool.length)];
  if (pick === lastPicked && pool.length > 1) {
    pick = pool[(pool.indexOf(pick) + 1) % pool.length];
  }
  lastPicked = pick;
  return pick;
}
