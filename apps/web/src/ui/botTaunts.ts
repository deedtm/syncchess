import type { Locale } from '../i18n';

export type BotTauntReason = 'win' | 'resign' | 'timeout';

export const BOT_AVATAR_SVG = `
<svg viewBox="0 0 64 64" width="56" height="56" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="bot-antenna">
    <line x1="32" y1="14" x2="32" y2="7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    <circle class="bot-antenna-dot" cx="32" cy="5.5" r="3.5" fill="var(--accent-gold)"/>
  </g>
  <rect x="6" y="25" width="6" height="14" rx="3" fill="var(--border-strong)"/>
  <rect x="52" y="25" width="6" height="14" rx="3" fill="var(--border-strong)"/>
  <rect x="11" y="14" width="42" height="40" rx="13" fill="var(--bg-card)" stroke="var(--accent-gold)" stroke-width="2.5"/>
  <rect x="17" y="22" width="30" height="14" rx="6" fill="var(--bg-panel)"/>
  <g class="bot-eyes">
    <circle cx="25.5" cy="29.5" r="3.6" fill="var(--accent-gold)"/>
    <circle cx="39.5" cy="29.5" r="3.6" fill="var(--accent-gold)"/>
    <circle cx="26.8" cy="28.6" r="1.3" fill="var(--bg-panel)"/>
    <circle cx="40.8" cy="28.6" r="1.3" fill="var(--bg-panel)"/>
    <path d="M20.5 25.5L30.5 28.5" stroke="var(--bg-panel)" stroke-width="3" stroke-linecap="round"/>
    <path d="M44.5 25.5L34.5 28.5" stroke="var(--bg-panel)" stroke-width="3" stroke-linecap="round"/>
  </g>
  <g class="bot-mouth">
    <rect x="22" y="42" width="20" height="6.5" rx="3.2" fill="var(--bg-panel)" stroke="var(--accent-gold)" stroke-width="1.6"/>
    <line x1="27.5" y1="42.5" x2="27.5" y2="48" stroke="var(--accent-gold)" stroke-width="1.3"/>
    <line x1="32" y1="42.5" x2="32" y2="48" stroke="var(--accent-gold)" stroke-width="1.3"/>
    <line x1="36.5" y1="42.5" x2="36.5" y2="48" stroke="var(--accent-gold)" stroke-width="1.3"/>
  </g>
</svg>
`;

export const BOT_MINI_ICON_SVG = `
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <line x1="12" y1="5" x2="12" y2="2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  <circle cx="12" cy="2.2" r="1.6" fill="currentColor"/>
  <rect x="3.5" y="6" width="17" height="14.5" rx="5" stroke="currentColor" stroke-width="1.9" fill="color-mix(in oklch, currentColor 18%, transparent)"/>
  <circle cx="9.2" cy="12" r="1.5" fill="currentColor"/>
  <circle cx="14.8" cy="12" r="1.5" fill="currentColor"/>
  <path d="M8.5 16.3C10 17.5 14 17.5 15.5 16.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
</svg>
`;

const TAUNTS_EN: Record<BotTauntReason, readonly string[]> = {
  win: [
    'ez clap lolz u rly thot that move wuz big brain??',
    'bro i didnt evn turn on my coolin fan for that w',
    'skill issue tbh... maybe try checkers nxt time??',
    'aww u tried SO hard!! too bad i only needed like 2ms lol',
    'thx for the free tutorial on how NOT to play hihi',
    'my grandma plays better and shes literally a toaster',
    'u played ur best... wait rly THAT was ur best?? ouch',
    'gg no re... jk pls rematch i like free wins!!',
    'dont cry its just math bro, math hates u today',
    'did u drop ur mouse or did u actually mean that lol',
    'imagine losing to like 400 lines of javascript lmao',
    'beep boop ur king go bye bye. better luck in 2099!!',
  ],
  resign: [
    'oh we quittin alrdy?? i barely warmed up my cpus!!',
    'ragequit speedrun any% world record congrats lolz',
    'u saved us both time tbh i saw mate in like 2sec',
    'bye bye white flaggy!! dont forget to breathe ok?',
    'smartest move u played all game was hitting resign ngl',
  ],
  timeout: [
    'hello?? earth to human?? u fell asleep on the clock lol',
    'tick tock boom!! thinking real hard for nothing huh',
    'i calculated 10k moves while u stared at 1 pawn lmao',
    'u know theres a timer right?? asking for a friend',
  ],
};

const TAUNTS_RU: Record<BotTauntReason, readonly string[]> = {
  win: [
    'изи каточка братик а ты рил думал што эта хитры план??',
    'лол я даж кулер не включил а у тя уже король упал',
    'не плакай пажалуста... я просто чут чут умнее калькулятора',
    'спс за разминку бро мб в шашки папробовать??',
    'оойй ты так старался ахаха но чот нипалучилось((',
    'я думал ты спецом поддаёшся... стой это был твой МАКСИМУМ??',
    'проиграть 400 строчкам кода это конешно талантище ыыы',
    'не ну ты почти выиграл!! ну лан шучу не почти ваще',
    'бип буп твой король улетел в стратосферу хихи',
    'нажми реванш ну пажалуста мне скушно без изи побед',
    'мишка косолапый и тот бы лучше паходил честно говоря',
    'скилл ишью братишка папробуй не закрывать глазки на ходе',
  ],
  resign: [
    'уже сдаёшся?? я даж пингвинчика не успел пасчитать ыы',
    'самый умный твой ход за всю партию это кнопка сдаться лол',
    'оой ну куда ты белый флаг!! ток весело стало ведь((',
    'спидран по ливу из партии засчитан поздравляю братик',
    'прально сэкономил время мне всё равно лень было добивать',
  ],
  timeout: [
    'алло гараж там таймер тикал если што ахаха',
    'я 10 тыщ ходов пасчитал пока ты на одну пешку залипал',
    'ну уснул и уснул чё бубнить то... спи дальше бро',
    'тик так бум!! думать нада чут чут быстрее калькулятора',
  ],
};

let lastPicked = '';

export function pickBotWinTaunt(locale: Locale, reason: BotTauntReason): string {
  const pool = (locale === 'ru' ? TAUNTS_RU : TAUNTS_EN)[reason];
  if (pool.length <= 1) return pool[0] ?? '';
  let pick = pool[Math.floor(Math.random() * pool.length)];
  if (pick === lastPicked) {
    pick = pool[(pool.indexOf(pick) + 1) % pool.length];
  }
  lastPicked = pick;
  return pick;
}
