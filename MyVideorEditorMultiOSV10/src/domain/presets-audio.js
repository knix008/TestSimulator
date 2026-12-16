// The library's music and sound effects, in categories of 102 each (a multiple of the three-to-a-row
// grid, so no row is half empty). Nothing is stored: every item is a recipe that media/synth-music.js
// or media/synth-sounds.js plays only when the item is heard or used. The first presets (MUSIC and
// SOUNDS in presets.js) keep their ids and their sound; they sit in the category that suits them.
// Ids: music `<genre>-<n>`, sounds `<category>-<family>[-<variant>]`. Names are [Korean, English]. Pure.
import { MUSIC, SOUNDS } from './presets.js';

export const PER_CATEGORY = 102;

/** A repeatable random stream from a string (the same id always gets the same choices). */
function stream(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = h >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// ───────────────────────── music: genres, each with its tempo range, minor share, lengths and names

const GENRES = [
  {
    id: 'pop', ko: '경쾌한 팝', en: 'Upbeat pop', icon: 'music', bpm: [100, 128], minor: 0.2, lengths: [24, 30, 32, 40], olds: ['upbeat'],
    adj: [['신나는', 'Happy'], ['반짝이는', 'Shiny'], ['햇살 가득한', 'Sunny'], ['달콤한', 'Sweet'], ['설레는', 'Fluttering'], ['상큼한', 'Fresh'], ['환한', 'Bright'], ['들뜬', 'Giddy'], ['뜨거운', 'Hot'], ['즐거운', 'Joyful'], ['알록달록한', 'Colorful'], ['가벼운', 'Light']],
    noun: [['여름', 'Summer'], ['오후', 'Afternoon'], ['드라이브', 'Drive'], ['파티', 'Party'], ['하루', 'Day'], ['거리', 'Street'], ['주말', 'Weekend'], ['댄스', 'Dance'], ['풍선', 'Balloons']],
  },
  {
    id: 'calm', ko: '잔잔한 앰비언트', en: 'Calm & ambient', icon: 'moon', bpm: [56, 80], minor: 0.35, lengths: [32, 40, 45, 60], olds: ['ambient'],
    adj: [['고요한', 'Still'], ['잔잔한', 'Gentle'], ['포근한', 'Cozy'], ['푸른', 'Blue'], ['아득한', 'Faraway'], ['느린', 'Slow'], ['맑은', 'Clear'], ['은은한', 'Soft'], ['꿈꾸는', 'Dreaming'], ['조용한', 'Quiet'], ['따스한', 'Warm'], ['깊은', 'Deep']],
    noun: [['새벽', 'Dawn'], ['호수', 'Lake'], ['구름', 'Clouds'], ['숲', 'Forest'], ['바다', 'Ocean'], ['별빛', 'Starlight'], ['안개', 'Mist'], ['정원', 'Garden'], ['달빛', 'Moonlight']],
  },
  {
    id: 'cinematic', ko: '시네마틱·웅장한', en: 'Cinematic & epic', icon: 'clapper', bpm: [70, 100], minor: 0.75, lengths: [30, 32, 40, 45], olds: ['epic', 'suspense'],
    adj: [['웅장한', 'Epic'], ['장엄한', 'Majestic'], ['영웅의', 'Heroic'], ['어두운', 'Dark'], ['거대한', 'Mighty'], ['비장한', 'Fateful'], ['전설의', 'Legendary'], ['긴박한', 'Urgent'], ['차가운', 'Cold'], ['불타는', 'Burning'], ['신비로운', 'Mysterious'], ['마지막', 'Final']],
    noun: [['여정', 'Journey'], ['전투', 'Battle'], ['왕국', 'Kingdom'], ['폭풍', 'Storm'], ['서막', 'Prologue'], ['추격', 'Chase'], ['결전', 'Showdown'], ['하늘', 'Skies'], ['맹세', 'Oath']],
  },
  {
    id: 'electronic', ko: '일렉트로닉', en: 'Electronic', icon: 'animEqualizer', bpm: [118, 132], minor: 0.6, lengths: [24, 30, 32, 40], olds: ['electro'],
    adj: [['네온', 'Neon'], ['디지털', 'Digital'], ['한밤의', 'Midnight'], ['빛나는', 'Glowing'], ['초고속', 'Hyperspeed'], ['얼어붙은', 'Frozen'], ['미래의', 'Future'], ['짜릿한', 'Electric'], ['우주의', 'Cosmic'], ['레이저', 'Laser'], ['크롬', 'Chrome'], ['새벽의', 'After-hours']],
    noun: [['도시', 'City'], ['클럽', 'Club'], ['파도', 'Waves'], ['신호', 'Signal'], ['리듬', 'Rhythm'], ['궤도', 'Orbit'], ['고속도로', 'Highway'], ['꿈', 'Dreams'], ['맥박', 'Pulse']],
  },
  {
    id: 'acoustic', ko: '어쿠스틱·피아노', en: 'Acoustic & piano', icon: 'note', bpm: [68, 112], minor: 0.3, lengths: [30, 32, 36, 40], olds: ['piano', 'happy'],
    adj: [['따뜻한', 'Warm'], ['소박한', 'Simple'], ['다정한', 'Tender'], ['그리운', 'Longing'], ['맑은', 'Clear'], ['작은', 'Little'], ['편안한', 'Easy'], ['오래된', 'Old'], ['포근한', 'Cozy'], ['느긋한', 'Lazy'], ['사랑스러운', 'Lovely'], ['조용한', 'Quiet']],
    noun: [['편지', 'Letter'], ['오솔길', 'Path'], ['오후', 'Afternoon'], ['기억', 'Memories'], ['창가', 'Window'], ['카페', 'Café'], ['산책', 'Stroll'], ['고향', 'Hometown'], ['노래', 'Song']],
  },
  {
    id: 'retro', ko: '레트로·8비트', en: 'Retro & chiptune', icon: 'dice', bpm: [112, 160], minor: 0.4, lengths: [20, 24, 28, 32], olds: ['retro'],
    adj: [['8비트', '8-bit'], ['픽셀', 'Pixel'], ['레트로', 'Retro'], ['오락실', 'Arcade'], ['보너스', 'Bonus'], ['마법의', 'Magic'], ['용감한', 'Brave'], ['비밀', 'Secret'], ['신비한', 'Mystic'], ['최종', 'Final'], ['숨겨진', 'Hidden'], ['슈퍼', 'Super']],
    noun: [['모험', 'Adventure'], ['던전', 'Dungeon'], ['스테이지', 'Stage'], ['성', 'Castle'], ['보스', 'Boss'], ['영웅', 'Hero'], ['동굴', 'Cave'], ['우주선', 'Starship'], ['레이스', 'Race']],
  },
  {
    id: 'corporate', ko: '기업·프레젠테이션', en: 'Corporate', icon: 'presentation', bpm: [92, 118], minor: 0.1, lengths: [30, 32, 40, 45], olds: ['corporate'],
    adj: [['새로운', 'New'], ['밝은', 'Bright'], ['힘찬', 'Driven'], ['희망찬', 'Hopeful'], ['스마트한', 'Smart'], ['자신 있는', 'Confident'], ['깔끔한', 'Clean'], ['앞서가는', 'Forward'], ['든든한', 'Solid'], ['빛나는', 'Shining'], ['함께하는', 'United'], ['성장하는', 'Growing']],
    noun: [['시작', 'Start'], ['내일', 'Tomorrow'], ['비전', 'Vision'], ['아이디어', 'Ideas'], ['성공', 'Success'], ['팀', 'Team'], ['미래', 'Future'], ['발걸음', 'Steps'], ['혁신', 'Innovation']],
  },
  {
    id: 'lofi', ko: '힙합·로파이', en: 'Hip-hop & lo-fi', icon: 'animReels', bpm: [70, 96], minor: 0.55, lengths: [24, 30, 32, 40], olds: ['chill'],
    adj: [['나른한', 'Sleepy'], ['비 오는', 'Rainy'], ['한밤의', 'Midnight'], ['빈티지', 'Vintage'], ['도시의', 'Urban'], ['흐린', 'Cloudy'], ['몽롱한', 'Hazy'], ['쿨한', 'Cool'], ['느린', 'Slow'], ['낡은', 'Dusty'], ['조용한', 'Quiet'], ['부드러운', 'Mellow']],
    noun: [['공부', 'Study'], ['골목', 'Alley'], ['창문', 'Window'], ['카세트', 'Cassette'], ['일요일', 'Sunday'], ['산책', 'Walk'], ['레코드', 'Records'], ['옥상', 'Rooftop'], ['버스', 'Bus ride']],
  },
  {
    id: 'jazz', ko: '재즈·블루스', en: 'Jazz & blues', icon: 'note', bpm: [84, 150], minor: 0.45, lengths: [24, 30, 32, 40], olds: [],
    adj: [['밤늦은', 'Late-night'], ['푸른', 'Blue'], ['벨벳', 'Velvet'], ['나른한', 'Lazy'], ['담배 연기 같은', 'Smoky'], ['세련된', 'Classy'], ['비밀스러운', 'Secret'], ['흔들리는', 'Swinging'], ['달콤한', 'Sweet'], ['오래된', 'Old'], ['은은한', 'Mellow'], ['뉴욕의', 'New York']],
    noun: [['클럽', 'Club'], ['칵테일', 'Cocktail'], ['트리오', 'Trio'], ['산책', 'Stroll'], ['지하철', 'Subway'], ['가로등', 'Streetlight'], ['노트', 'Note'], ['라운지', 'Lounge'], ['자정', 'Midnight']],
  },
  {
    id: 'world', ko: '라틴·월드', en: 'Latin & world', icon: 'sun', bpm: [92, 124], minor: 0.5, lengths: [24, 30, 32, 40], olds: [],
    adj: [['뜨거운', 'Hot'], ['이국적인', 'Exotic'], ['황금빛', 'Golden'], ['바닷가의', 'Seaside'], ['춤추는', 'Dancing'], ['붉은', 'Red'], ['사막의', 'Desert'], ['열대의', 'Tropical'], ['축제의', 'Festive'], ['여행자의', "Traveler's"], ['향기로운', 'Fragrant'], ['태양의', "Sun's"]],
    noun: [['광장', 'Plaza'], ['시장', 'Market'], ['해변', 'Beach'], ['노을', 'Sunset'], ['카라반', 'Caravan'], ['섬', 'Island'], ['기타', 'Guitar'], ['축제', 'Fiesta'], ['항구', 'Harbor']],
  },
  {
    id: 'holiday', ko: '명절·축하', en: 'Holidays & celebration', icon: 'sparkles', bpm: [88, 132], minor: 0.1, lengths: [24, 28, 30, 32], olds: [],
    adj: [['눈 내리는', 'Snowy'], ['반짝이는', 'Twinkling'], ['즐거운', 'Merry'], ['따뜻한', 'Warm'], ['행복한', 'Happy'], ['설레는', 'Excited'], ['은빛', 'Silver'], ['촛불 켠', 'Candlelit'], ['정다운', 'Friendly'], ['축복의', 'Blessed'], ['겨울의', 'Winter'], ['별이 빛나는', 'Starry']],
    noun: [['종소리', 'Bells'], ['선물', 'Presents'], ['썰매', 'Sleigh'], ['벽난로', 'Fireplace'], ['생일', 'Birthday'], ['결혼식', 'Wedding'], ['새해', 'New Year'], ['케이크', 'Cake'], ['마을', 'Village']],
  },
  {
    id: 'kids', ko: '어린이·장난', en: 'Kids & playful', icon: 'stickers', bpm: [104, 140], minor: 0.05, lengths: [20, 24, 28, 30], olds: [],
    adj: [['통통 튀는', 'Bouncy'], ['장난스러운', 'Playful'], ['작은', 'Tiny'], ['간질간질한', 'Tickly'], ['무지개', 'Rainbow'], ['꼬마', 'Little'], ['깡충깡충', 'Hoppy'], ['느릿느릿', 'Plodding'], ['웃는', 'Giggling'], ['사탕', 'Candy'], ['빙글빙글', 'Twirly'], ['용감한', 'Brave']],
    noun: [['토끼', 'Bunny'], ['곰돌이', 'Teddy bear'], ['놀이터', 'Playground'], ['기차', 'Train'], ['오리', 'Duck'], ['로봇', 'Robot'], ['소풍', 'Picnic'], ['장난감', 'Toys'], ['공룡', 'Dinosaur']],
  },
  {
    id: 'rock', ko: '록', en: 'Rock', icon: 'trackAudio', bpm: [104, 164], minor: 0.55, lengths: [24, 28, 30, 32], olds: [],
    adj: [['거친', 'Rough'], ['질주하는', 'Racing'], ['뜨거운', 'Burning'], ['자유로운', 'Free'], ['시끄러운', 'Loud'], ['강철', 'Steel'], ['불붙은', 'Ignited'], ['반항하는', 'Rebel'], ['끝없는', 'Endless'], ['무거운', 'Heavy'], ['전기', 'Electric'], ['폭발하는', 'Explosive']],
    noun: [['도로', 'Road'], ['엔진', 'Engine'], ['무대', 'Stage'], ['심장', 'Heart'], ['천둥', 'Thunder'], ['차고', 'Garage'], ['번개', 'Lightning'], ['사막', 'Desert'], ['함성', 'Roar']],
  },
  {
    id: 'funk', ko: '펑크·디스코', en: 'Funk & disco', icon: 'fxPulse', bpm: [98, 124], minor: 0.5, lengths: [24, 30, 32, 36], olds: [],
    adj: [['끈적한', 'Sticky'], ['반짝이', 'Glitter'], ['멋 부린', 'Stylish'], ['토요일 밤의', 'Saturday-night'], ['미끄러지는', 'Sliding'], ['느긋한', 'Laid-back'], ['빙글 도는', 'Spinning'], ['금빛', 'Golden'], ['들썩이는', 'Grooving'], ['번쩍이는', 'Flashy'], ['쫀득한', 'Chewy'], ['새까만', 'Jet-black']],
    noun: [['미러볼', 'Mirror ball'], ['구두', 'Shoes'], ['베이스', 'Bass'], ['플로어', 'Floor'], ['선글라스', 'Shades'], ['롤러장', 'Roller rink'], ['캐딜락', 'Convertible'], ['소울', 'Soul'], ['스텝', 'Steps']],
  },
  {
    id: 'trap', ko: '트랩·어두운 비트', en: 'Trap & dark beats', icon: 'fxGlitch', bpm: [64, 78], minor: 0.95, lengths: [24, 30, 32, 36], olds: [],
    adj: [['검은', 'Black'], ['차가운', 'Icy'], ['무거운', 'Heavy'], ['독한', 'Toxic'], ['그림자', 'Shadow'], ['밤의', 'Night'], ['강렬한', 'Fierce'], ['유령', 'Ghost'], ['붉은', 'Crimson'], ['위험한', 'Dangerous'], ['깊은', 'Deep'], ['왕의', "King's"]],
    noun: [['808', '808'], ['거리', 'Streets'], ['왕관', 'Crown'], ['다이아몬드', 'Diamonds'], ['늑대', 'Wolf'], ['연기', 'Smoke'], ['가면', 'Mask'], ['탑', 'Tower'], ['미로', 'Maze']],
  },
];

function genreTracks(genre) {
  const olds = genre.olds.map((id) => MUSIC.find((m) => m.id === id)).filter(Boolean).map((m) => ({ ...m, genre: genre.id, category: genre.id }));
  // Every adjective × noun pair once, in a shuffled (but fixed) order.
  const pairs = [];
  for (const a of genre.adj) for (const n of genre.noun) pairs.push([a, n]);
  const rnd = stream(`names:${genre.id}`);
  for (let i = pairs.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); [pairs[i], pairs[j]] = [pairs[j], pairs[i]]; }
  const made = [];
  for (let i = 0; made.length < PER_CATEGORY - olds.length; i += 1) {
    const id = `${genre.id}-${made.length + 1}`;
    const r = stream(id);
    const [[aKo, aEn], [nKo, nEn]] = pairs[i];
    const bpm = Math.round(genre.bpm[0] + r() * (genre.bpm[1] - genre.bpm[0]));
    made.push({
      id, ko: `${aKo} ${nKo}`, en: `${aEn} ${nEn}`, genre: genre.id, category: genre.id,
      bpm, key: KEYS[Math.floor(r() * 12)], mood: r() < genre.minor ? 'minor' : 'major', seconds: genre.lengths[Math.floor(r() * genre.lengths.length)],
    });
  }
  return [...olds, ...made];
}

/** Music categories: [{ id, ko, en, icon, items }]. */
export const MUSIC_CATEGORIES = GENRES.map((g) => ({ id: g.id, ko: g.ko, en: g.en, icon: g.icon, items: genreTracks(g) }));

// ───────────────────────── sound effects: categories of 17 families × 6 variants (the old ones in place)

// Variants: [id, ko, en, params]. Params: len (× length), pitch (semitones), bright (× tone), gain,
// speed (× event rate), wobble (vibrato), dist (far away), room (reverb), retro (square waves).
const V = (id, ko, en, params = {}) => ({ id, ko, en, params });
const PLAIN = V('', '', '');

const SOUND_GROUPS = [
  {
    id: 'transitions', prefix: 'tr', ko: '전환 효과음', en: 'Transitions', icon: 'trCross',
    variants: [PLAIN, V('short', '짧은', 'Short', { len: 0.6 }), V('long', '긴', 'Long', { len: 1.6 }), V('bright', '밝은', 'Bright', { pitch: 5, bright: 1.5 }), V('deep', '묵직한', 'Deep', { pitch: -7, bright: 0.55 }), V('soft', '부드러운', 'Soft', { gain: 0.65, bright: 0.75 })],
    families: [['whoosh', '휙 소리', 'Whoosh', 0.9, 'whoosh'], ['swoosh', '쉭 소리', 'Swoosh', 0.6], ['swish', '바람 가르는 소리', 'Swish', 0.4], ['riser', '상승음', 'Riser', 2.5, 'rise'], ['toneRiser', '음정 상승', 'Tone riser', 2.2], ['downlifter', '하강 스윕', 'Downlifter', 2], ['drop', '하강음', 'Drop', 1.2, 'drop'], ['subDrop', '저음 드롭', 'Sub drop', 1.6], ['reverseCymbal', '거꾸로 심벌', 'Reverse cymbal', 2], ['tapeStop', '테이프 멈춤', 'Tape stop', 1.2], ['rewind', '되감기', 'Rewind', 1.2], ['glitch', '글리치', 'Glitch', 0.8], ['zip', '지퍼', 'Zip', 0.5], ['swipe', '스와이프', 'Swipe', 0.35], ['passBy', '스쳐 지나감', 'Fly-by', 1.4], ['spin', '회전음', 'Spin', 1.2], ['shimmer', '반짝임 전환', 'Shimmer', 1.6]],
  },
  {
    id: 'ui', prefix: 'ui', ko: 'UI·알림', en: 'UI & alerts', icon: 'pointer',
    variants: [PLAIN, V('soft', '부드러운', 'Soft', { gain: 0.65, bright: 0.6 }), V('crisp', '또렷한', 'Crisp', { bright: 1.6, len: 0.8 }), V('high', '높은', 'High', { pitch: 7 }), V('low', '낮은', 'Low', { pitch: -7 }), V('retro', '레트로', 'Retro', { retro: true })],
    families: [['click', '딸깍', 'Click', 0.12, 'click'], ['tap', '톡', 'Tap', 0.15], ['pop', '뽁', 'Pop', 0.25, 'pop'], ['beep', '삐', 'Beep', 0.4, 'beep'], ['doubleBeep', '삐삐', 'Double beep', 0.5], ['notify', '알림음', 'Notification', 0.9, 'notify'], ['success', '성공', 'Success', 0.8], ['error', '오류', 'Error', 0.6], ['warning', '경고음', 'Warning', 1], ['toggleOn', '켜기', 'Toggle on', 0.2], ['toggleOff', '끄기', 'Toggle off', 0.2], ['message', '메시지 도착', 'Message', 0.7], ['keypress', '키 입력', 'Key press', 0.12], ['select', '선택', 'Select', 0.25], ['tick', '틱', 'Tick', 0.08], ['bubble', '물방울', 'Bubble', 0.3], ['unlock', '잠금 해제', 'Unlock', 0.5]],
  },
  {
    id: 'impacts', prefix: 'im', ko: '타격·충돌', en: 'Impacts', icon: 'fxShake',
    variants: [PLAIN, V('heavy', '묵직한', 'Heavy', { pitch: -5, len: 1.3 }), V('light', '가벼운', 'Light', { pitch: 5, len: 0.7, gain: 0.8 }), V('distant', '먼', 'Distant', { dist: 1 }), V('huge', '거대한', 'Huge', { pitch: -9, len: 1.8, room: 0.45 }), V('tight', '단단한', 'Tight', { len: 0.5, bright: 1.3 })],
    families: [['boom', '쿵', 'Boom', 1.6, 'boom'], ['hit', '타격', 'Hit', 0.8], ['thud', '둔탁한 소리', 'Thud', 0.6], ['punch', '펀치', 'Punch', 0.4], ['slam', '쾅', 'Slam', 1], ['crash', '와장창', 'Crash', 1.6], ['metalHit', '쇠 부딪힘', 'Metal hit', 1.5], ['woodKnock', '나무 두드림', 'Wood knock', 0.4], ['explosion', '폭발', 'Explosion', 2.5], ['subHit', '저음 타격', 'Sub hit', 1.4], ['trailerHit', '예고편 타격', 'Trailer hit', 2.2], ['bodyFall', '넘어짐', 'Body fall', 0.8], ['doorSlam', '문 쾅', 'Door slam', 0.9], ['stomp', '발 구르기', 'Stomp', 0.6], ['rumble', '우르릉', 'Rumble', 2.5], ['clang', '땡그랑', 'Clang', 1.2], ['smash', '부서짐', 'Smash', 1.2]],
  },
  {
    id: 'nature', prefix: 'na', ko: '자연·날씨', en: 'Nature & weather', icon: 'sun',
    variants: [PLAIN, V('gentle', '잔잔한', 'Gentle', { gain: 0.7, speed: 0.6, bright: 0.8 }), V('strong', '강한', 'Strong', { speed: 1.7, bright: 1.2 }), V('distant', '멀리서 들리는', 'Distant', { dist: 1 }), V('close', '가까운', 'Close', { bright: 1.3, pitch: 2 }), V('long', '긴', 'Long', { len: 1.8 })],
    families: [['rain', '빗소리', 'Rain', 5], ['thunder', '천둥', 'Thunder', 4], ['wind', '바람', 'Wind', 5], ['waves', '파도', 'Waves', 6], ['stream', '시냇물', 'Stream', 5], ['birds', '새소리', 'Birdsong', 4], ['crickets', '귀뚜라미', 'Crickets', 4], ['frogs', '개구리', 'Frogs', 4], ['owl', '부엉이', 'Owl', 3], ['fire', '모닥불', 'Campfire', 5], ['leaves', '나뭇잎 바스락', 'Rustling leaves', 3], ['drips', '물방울 떨어짐', 'Dripping', 4], ['storm', '폭풍', 'Storm', 6], ['cuckoo', '뻐꾸기', 'Cuckoo', 3], ['bees', '벌', 'Bees', 4], ['hail', '우박', 'Hail', 4], ['cicadas', '매미', 'Cicadas', 4]],
  },
  {
    id: 'people', prefix: 'pe', ko: '사람·군중', en: 'People & crowd', icon: 'user',
    variants: [PLAIN, V('small', '작은', 'Small', { gain: 0.7, speed: 0.6 }), V('big', '큰', 'Big', { speed: 1.6, room: 0.3 }), V('distant', '먼', 'Distant', { dist: 1 }), V('close', '가까운', 'Close', { bright: 1.25 }), V('excited', '신나는', 'Excited', { speed: 1.4, pitch: 2 })],
    families: [['applause', '박수 소리', 'Applause', 3, 'applause'], ['cheer', '환호', 'Cheers', 3], ['crowd', '웅성거림', 'Crowd murmur', 4], ['rhythmClap', '박자 박수', 'Rhythmic claps', 3], ['footsteps', '발소리', 'Footsteps', 3], ['running', '뛰는 소리', 'Running', 3], ['heartbeat', '심장 소리', 'Heartbeat', 2, 'heartbeat'], ['whistle', '휘파람', 'Whistle', 1.5], ['wolfWhistle', '감탄 휘파람', 'Wolf whistle', 1], ['snap', '손가락 튕기기', 'Finger snap', 0.4], ['knock', '노크', 'Knock', 1.2], ['breath', '숨소리', 'Breath', 2.5], ['wow', '우와', 'Wow', 1.6], ['aww', '아쉬운 탄식', 'Aww', 1.6], ['laugh', '웃음소리', 'Laughter', 2], ['hum', '허밍', 'Humming', 2.5], ['stadium', '경기장 함성', 'Stadium', 4]],
  },
  {
    id: 'machines', prefix: 'mc', ko: '기계·기술', en: 'Machines & tech', icon: 'gear',
    variants: [PLAIN, V('old', '낡은', 'Old', { bright: 0.45, dist: 0.5 }), V('clean', '깨끗한', 'Clean', { bright: 1.3 }), V('fast', '빠른', 'Fast', { speed: 1.6, len: 0.8 }), V('slow', '느린', 'Slow', { speed: 0.6, pitch: -3, len: 1.3 }), V('big', '큰', 'Big', { pitch: -6, room: 0.35, len: 1.2 })],
    families: [['typing', '타자 소리', 'Typing', 2, 'typing'], ['shutter', '셔터', 'Camera shutter', 0.35, 'shutter'], ['laser', '레이저', 'Laser', 0.5, 'laser'], ['phoneRing', '전화벨', 'Phone ring', 2.5], ['alarm', '알람', 'Alarm clock', 2.5], ['siren', '사이렌', 'Siren', 3], ['engine', '엔진', 'Engine', 3], ['motor', '모터', 'Motor', 2.5], ['robot', '로봇', 'Robot', 1.5], ['data', '데이터 전송', 'Data transfer', 2], ['printer', '프린터', 'Printer', 2.5], ['servo', '서보 모터', 'Servo', 1], ['powerUp', '전원 켜짐', 'Power up', 1.5], ['powerDown', '전원 꺼짐', 'Power down', 1.5], ['zap', '전기 지직', 'Electric zap', 0.8], ['scanner', '스캐너', 'Scanner', 2], ['sonar', '소나', 'Sonar', 2.5]],
  },
  {
    id: 'stingers', prefix: 'st', ko: '음악 효과음', en: 'Musical stingers', icon: 'sparkles',
    variants: [PLAIN, V('short', '짧은', 'Short', { len: 0.6 }), V('grand', '웅장한', 'Grand', { pitch: -5, room: 0.45, len: 1.3 }), V('bright', '밝은', 'Bright', { pitch: 5, bright: 1.3 }), V('dark', '어두운', 'Dark', { pitch: -3, bright: 0.5 }), V('soft', '부드러운', 'Soft', { gain: 0.65, bright: 0.7 })],
    families: [['chime', '차임', 'Chime', 2, 'chime'], ['ding', '딩', 'Ding', 1.4, 'ding'], ['fanfare', '팡파르', 'Fanfare', 2.5], ['fail', '실패', 'Fail', 2.5], ['jingle', '성공 징글', 'Success jingle', 1.5], ['levelUp', '레벨 업', 'Level up', 1.2], ['sparkle', '마법 반짝임', 'Magic sparkle', 1.6], ['harp', '하프 글리산도', 'Harp glissando', 1.8], ['bell', '종소리', 'Bell', 3], ['gong', '징', 'Gong', 4], ['suspense', '긴장 스팅', 'Suspense sting', 2.5], ['horror', '공포 스팅', 'Horror sting', 2.5], ['tada', '짜잔', 'Ta-da', 1.5], ['drumRoll', '드럼롤', 'Drum roll', 2.5], ['cymbal', '심벌', 'Cymbal crash', 2.5], ['chordStab', '화음 한 방', 'Chord stab', 1.2], ['gameOver', '게임 오버', 'Game over', 2]],
  },
  {
    id: 'cartoon', prefix: 'ct', ko: '만화·코믹', en: 'Cartoon & comedy', icon: 'stickers',
    variants: [PLAIN, V('small', '작은', 'Small', { pitch: 7, len: 0.7 }), V('big', '큰', 'Big', { pitch: -7, len: 1.4 }), V('fast', '빠른', 'Fast', { speed: 1.6, len: 0.7 }), V('slow', '느린', 'Slow', { speed: 0.6, len: 1.5 }), V('silly', '우스꽝스러운', 'Silly', { wobble: 0.05 })],
    families: [['coin', '코인', 'Coin', 0.6, 'coin'], ['boing', '띠용', 'Boing', 1], ['slideUp', '올라가는 휘슬', 'Slide whistle up', 1], ['slideDown', '내려가는 휘슬', 'Slide whistle down', 1], ['bonk', '꽁', 'Bonk', 0.4], ['squeak', '삑삑이', 'Squeak', 0.4], ['spring', '스프링', 'Spring', 1], ['cork', '코르크 뽕', 'Cork pop', 0.5], ['honk', '빵빵', 'Honk', 0.8], ['wobble', '출렁', 'Wobble', 1.2], ['runAway', '후다닥', 'Run away', 1], ['splat', '철퍼덕', 'Splat', 0.6], ['rimshot', '개그 드럼', 'Rimshot', 1.2], ['fallWhistle', '떨어지는 휘파람', 'Falling whistle', 2], ['jump', '점프', 'Jump', 0.4], ['powerUp', '파워 업', 'Power-up', 1], ['hiccup', '딸꾹', 'Hiccup', 0.5]],
  },
];

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

function groupSounds(group) {
  const items = [];
  // Variant by variant (all plain ones first), so the list reads family by family within a variant.
  for (const variant of group.variants) {
    for (const [family, ko, en, seconds, old] of group.families) {
      if (!variant.id && old) {
        const def = SOUNDS.find((s) => s.id === old);
        items.push({ ...def, category: group.id, family, params: {} });
        continue;
      }
      const p = variant.params;
      items.push({
        id: variant.id ? `${group.prefix}-${family}-${variant.id}` : `${group.prefix}-${family}`,
        ko: variant.id ? `${variant.ko} ${ko}` : ko, en: variant.id ? `${variant.en} ${lowerFirst(en)}` : en,
        seconds: Math.round(seconds * (p.len ?? 1) * 100) / 100, category: group.id, family, params: p,
      });
    }
  }
  return items;
}

/** Sound-effect categories: [{ id, ko, en, icon, items }]. */
export const SOUND_CATEGORIES = SOUND_GROUPS.map((g) => ({ id: g.id, ko: g.ko, en: g.en, icon: g.icon, items: groupSounds(g) }));

const MUSIC_INDEX = new Map(MUSIC_CATEGORIES.flatMap((c) => c.items.map((m) => [m.id, m])));
const SOUND_INDEX = new Map(SOUND_CATEGORIES.flatMap((c) => c.items.map((s) => [s.id, s])));

/** A track outside the list, "new:<genre>:<any name>": the same name always gives the same music (asset packs). */
function newTrack(id) {
  const [, genreId, seed] = /^new:([a-z]+):([\w-]{1,60})$/.exec(id) ?? [];
  const genre = GENRES.find((g) => g.id === genreId);
  if (!genre || !seed) return null;
  const r = stream(id);
  for (let i = 0; i < 5; i += 1) r();
  const take = (list) => list[Math.floor(r() * list.length)];
  const [[aKo, aEn], [nKo, nEn]] = [take(genre.adj), take(genre.noun)];
  return { id, ko: `${aKo} ${nKo}`, en: `${aEn} ${nEn}`, genre: genre.id, category: genre.id, bpm: Math.round(genre.bpm[0] + r() * (genre.bpm[1] - genre.bpm[0])), key: take(KEYS), mood: r() < genre.minor ? 'minor' : 'major', seconds: take(genre.lengths) };
}
export const musicById = (id) => MUSIC_INDEX.get(id) ?? newTrack(String(id));
export const soundById = (id) => SOUND_INDEX.get(id) ?? null;
export const ALL_MUSIC = [...MUSIC_INDEX.values()];
export const ALL_SOUNDS = [...SOUND_INDEX.values()];
