import type { Locale } from '../i18n';

// Unified minimalist neutral-cute bot outline used both idle in player bar and animated when speaking
export const BOT_ICON_SVG = `
<svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="bot-antenna">
    <line x1="20" y1="10" x2="20" y2="4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <circle class="bot-antenna-dot" cx="20" cy="3.8" r="2.1" fill="currentColor"/>
  </g>
  <rect x="6" y="10" width="28" height="24" rx="8" stroke="currentColor" stroke-width="2.2"/>
  <circle cx="15" cy="20" r="2.1" fill="currentColor"/>
  <circle cx="25" cy="20" r="2.1" fill="currentColor"/>
  <line class="bot-mouth" x1="15.5" y1="27.5" x2="24.5" y2="27.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
</svg>
`;

const IN_GAME_TAUNTS_EN: readonly string[] = [
  'loooool... lol... loooool',
  'bruuuuh... bruhhhhhh',
  'shaaaking... ur hands shakin??',
  'freeeee... so freeeeee',
  'whaaaat... wut was thaaat',
  'cryyyy... cry more lolz',
  'ezzzzz... ez ez ezzzz',
  'nooooob... noooob alert',
  'hahaaa... ha... hahaaaaa',
  'blunderrrr... big blunderrr',
  'sleeeeping... wake uppp',
  'oopsss... ooooopsie',
  'weaaaak... so weaaaaak',
  'yawnnnn... yawny yawn',
  'bye byeee... piece go byeee',
  'uhhh... u okay bro???',
  'baaaad... sooo baaaad',
  'skiiiill... skill isshuuuue',
  'lmaaao... lmaooooooo',
  'whoopsyyy... whooooops',
  'emptyyy... empty boarddd',
  'tryyyy... try try againn',
  'hmmmm... hmmm... nope',
  'oof... ooooooooof',
  'sadge... sooo sadgeeee',
  'rip... riiiiiiip',
  'slowww... too slowwwww',
  'blind... bliiind spot??',
  'clownnn... honk honkkk',
  'gift... free gifttt thxxx',
  'miss... misss... missss',
  'oh noooo... anywayyy',
  'panik... panik panikkk',
  'boop... beep boop ez',
  'cook... u got cookeddd',
  'plsss... stop throwin plss',
];

const IN_GAME_TAUNTS_RU: readonly string[] = [
  'хаааа)))) ха))) хахаааа)))',
  'чееееел)))) ну чееееел)))))',
  'плаааачь)))) плачь плачь))))',
  'ой))) ручки))) трясуцаааа))))',
  'зевоооок)))) зивок))) хаха)))',
  'пуууусто)))) на даске пуууусто))))',
  'слааааба)))) оч слаааба)))))',
  'изииии))) изи изииии))))',
  'нуууууб)))) нубяраааа))))',
  'аааааа)))) кудаааа)))) хаха)))',
  'спяяяяш)))) проснись))))',
  'баааабах)))) минус фигурка))))',
  'ыыыыы)))) хаха))) ыыыы))))',
  'лооооол)))) лол))) лооооол))))',
  'бездаааарь)))) хихи))) бездаарь)))',
  'криннннж)))) кринжааааа))))',
  'не))) ну))) эээто))) ахаха))))',
  'подаааарк)))) спасибкиии))))',
  'жаааалко)))) так жаааалко))))',
  'уээээ)))) не плаааакай))))',
  'тильььт)))) тильтануууул))))',
  'кнопочки))) перепутал))) да??)))',
  'оп))) оп))) оп))) мимо))))',
  'рипппп)))) р и пппп))))',
  'фуууу)))) фу фууууу))))',
  'оййй))) мамочки))) штооо эт))))',
  'скуууушна)))) ск у ш н а)))',
  'глазки))) открой))) братик))))',
  'покаааа)))) фигурка покааа))))',
  'ээээ))) ты))) таво??))))',
  'бииип))) буууп))) изииии))))',
  'раздаааал)))) всё раздааал))))',
  'капеееец)))) ну ты даёёёш))))',
  'мууусор)))) мусорны ход))))',
  'тяжелоооо)))) даа??))) тяжелооо)))',
  'клоуууун)))) хонк хонк))))',
];

const EN_MASH_POOL = 'asdfghjklqwertyuiopzxcvbnm';
const RU_MASH_POOL = 'фывапролджйцукенгшщзхъэячсмитьбю';
const EN_PUNCT = ['?!', '...', '!!', ' lol', '???', 'zz', ' '];
const RU_PUNCT = [')))', ')))))', '??)', '...', ' ыы))', ')))) ', '!!))'];

let lastPicked = '';

function generateGibberish(locale: Locale): string {
  const pool = locale === 'ru' ? RU_MASH_POOL : EN_MASH_POOL;
  const punct = locale === 'ru' ? RU_PUNCT : EN_PUNCT;
  const targetLen = 30 + Math.floor(Math.random() * 25); // 30..54 chars
  let out = '';
  let run = 0;

  while (out.length < targetLen) {
    if (run >= 4 && Math.random() < 0.22) {
      out += punct[Math.floor(Math.random() * punct.length)];
      run = 0;
      continue;
    }
    const ch = pool[Math.floor(Math.random() * pool.length)];
    const rep = Math.random() < 0.16 ? 2 + Math.floor(Math.random() * 2) : 1;
    const styled = Math.random() < 0.18 ? ch.toUpperCase() : ch;
    out += styled.repeat(rep);
    run += rep;
  }

  const tail = locale === 'ru' ? '))))' : '???';
  return out.trimEnd() + tail;
}

export function pickInGameBotTaunt(locale: Locale): string {
  // ~20% chance to drop a long chaotic keyboard-smash string
  if (Math.random() < 0.2) {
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
