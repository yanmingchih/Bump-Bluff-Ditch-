export type SceneId = 'street' | 'bush' | 'paddy' | 'ditch' | 'mrt';
export type TrapKind = 'curb' | 'bush' | 'paddy' | 'ditch' | 'mrt_wall';

export type ObstacleKind =
  | 'pole'
  | 'transformer'
  | 'scooter'
  | 'pot'
  | 'tree'
  | 'bench'
  | 'cart'
  | 'cone'
  | 'pillar'
  | 'stanchion'
  | 'pedestrian';

export type ObstaclePlacement = 'curb_edge' | 'colonnade' | 'shoulder_parked' | 'commuter';

export type FlyingItemKind = 'boba' | 'slipper' | 'paper' | 'chicken' | 'easycard' | 'frog' | 'leaf';
export type TrickKind = 'ufo' | 'shoelace' | 'money' | 'roach' | 'teacher';

export interface ObstacleSpec {
  kind: ObstacleKind;
  label: string;
  placement: ObstaclePlacement;
  halfWidth: number;
  points: number;
  sfx: 'metal' | 'thud' | 'scooter' | 'pot' | 'mrt' | 'soft';
  callout: string;
  hitLines: readonly string[];
}

export interface TrickSpec {
  kind: TrickKind;
  callerLine: string;
  victimLine: string;
  decoyTag: string;
}

export interface SceneConfig {
  id: SceneId;
  name: string;
  shortTag: string;
  trap: TrapKind;
  trapLabel: string;
  trapCallout: string;
  trapLines: readonly string[];
  roadHalfWidth: number; // world x range of paved path before roadside trap/wall
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  roadDark: string;
  roadLight: string;
  edgeColor: string;
  sideBgA: string;
  sideBgB: string;
  accent: string;
  isIndoor: boolean;
  bannerText?: string;
  obstacles: readonly ObstacleKind[];
  items: readonly FlyingItemKind[];
}

export const OBSTACLE_SPECS: Record<ObstacleKind, ObstacleSpec> = {
  pole: {
    kind: 'pole',
    label: '電線桿',
    placement: 'curb_edge',
    halfWidth: 0.14,
    points: 120,
    sfx: 'metal',
    callout: '咣噹！',
    hitLines: ['靠腰電線桿！！', '頭好痛啦幹！', '眼冒金星了…', '這根桿子超硬的！'],
  },
  transformer: {
    kind: 'transformer',
    label: '變電箱',
    placement: 'curb_edge',
    halfWidth: 0.23,
    points: 150,
    sfx: 'thud',
    callout: '咚！！',
    hitLines: ['變電箱超硬的啦！', '我的膝蓋！！', '台電箱子佔半條人行道！'],
  },
  scooter: {
    kind: 'scooter',
    label: '路邊機車',
    placement: 'curb_edge',
    halfWidth: 0.23,
    points: 140,
    sfx: 'scooter',
    callout: '嗶嗶嗶！',
    hitLines: ['警報響了快跑！！', '後照鏡歪了啦！', '機車停太出來了吧！'],
  },
  pot: {
    kind: 'pot',
    label: '騎樓花盆',
    placement: 'curb_edge',
    halfWidth: 0.19,
    points: 100,
    sfx: 'pot',
    callout: '喀啦！',
    hitLines: ['阿嬤的花盆破了！', '全身都是土啦！', '完蛋要賠錢了！'],
  },
  tree: {
    kind: 'tree',
    label: '行道樹',
    placement: 'curb_edge',
    halfWidth: 0.18,
    points: 120,
    sfx: 'thud',
    callout: '碰！',
    hitLines: ['樹葉掉進領口了！', '撞到樹幹超痛！', '別推我撞樹啦！'],
  },
  bench: {
    kind: 'bench',
    label: '公園長椅',
    placement: 'curb_edge',
    halfWidth: 0.23,
    points: 130,
    sfx: 'thud',
    callout: '砰！',
    hitLines: ['小腿脛骨裂開了！', '撞到長椅扶手了！', '痛死我了！'],
  },
  cart: {
    kind: 'cart',
    label: '路邊發財車',
    placement: 'shoulder_parked',
    halfWidth: 0.27,
    points: 160,
    sfx: 'metal',
    callout: '哐啷！',
    hitLines: ['阿伯的發財車！！', '撞到鐵斗了啦！', '路這麼窄還停這邊！'],
  },
  cone: {
    kind: 'cone',
    label: '路邊三角錐',
    placement: 'curb_edge',
    halfWidth: 0.15,
    points: 95,
    sfx: 'pot',
    callout: '叩叩！',
    hitLines: ['三角錐飛走了！', '差點踢到起飛！', '這誰佔車位放的！'],
  },
  pillar: {
    kind: 'pillar',
    label: '捷運大柱',
    placement: 'colonnade',
    halfWidth: 0.22,
    points: 145,
    sfx: 'thud',
    callout: '咚！！',
    hitLines: ['捷運柱子超冰的！', '好丟臉大家都在看！', '不是說請勿推擠嗎！'],
  },
  stanchion: {
    kind: 'stanchion',
    label: '捷運導引欄',
    placement: 'curb_edge',
    halfWidth: 0.2,
    points: 125,
    sfx: 'mrt',
    callout: '匡啷！',
    hitLines: ['排隊紅龍被我勾到了！', '站務員看過來了啦！', '小心地滑牌飛走了！'],
  },
  pedestrian: {
    kind: 'pedestrian',
    label: '低頭通勤族',
    placement: 'commuter',
    halfWidth: 0.19,
    points: 115,
    sfx: 'soft',
    callout: '借過！',
    hitLines: ['對不起對不起！', '不要邊走邊滑手機！', '撞到路人超尷尬！'],
  },
};

export const SCENES: Record<SceneId, SceneConfig> = {
  street: {
    id: 'street',
    name: '放學一般馬路',
    shortTag: '電線桿・變電箱',
    trap: 'curb',
    trapLabel: '紅線騎樓牆',
    trapCallout: '刮到牆！',
    trapLines: ['擦到鐵捲門了啦！', '擠到紅線外了！', '別貼牆擠我！'],
    roadHalfWidth: 0.94,
    skyTop: '#242058',
    skyMid: '#C2533D',
    skyBottom: '#F59E0B',
    roadDark: '#475569',
    roadLight: '#526072',
    edgeColor: '#DC2626',
    sideBgA: '#334155',
    sideBgB: '#283444',
    accent: '#F97316',
    isIndoor: false,
    obstacles: ['pole', 'transformer', 'scooter', 'pot'],
    items: ['boba', 'slipper', 'paper', 'chicken'],
  },
  bush: {
    id: 'bush',
    name: '路邊草叢小徑',
    shortTag: '擠進草叢裡！',
    trap: 'bush',
    trapLabel: '茂密大草叢',
    trapCallout: '沙沙沙！',
    trapLines: ['靠腰有毛毛蟲！！', '我整個人埋進草叢了！', '樹枝插頭上啦！', '救命裡面有蚊子！'],
    roadHalfWidth: 0.88,
    skyTop: '#1D4ED8',
    skyMid: '#60A5FA',
    skyBottom: '#FDE68A',
    roadDark: '#78716C',
    roadLight: '#857E78',
    edgeColor: '#CBD5E1',
    sideBgA: '#166534',
    sideBgB: '#14532D',
    accent: '#22C55E',
    isIndoor: false,
    obstacles: ['tree', 'bench', 'pot'],
    items: ['leaf', 'boba', 'slipper', 'paper'],
  },
  paddy: {
    id: 'paddy',
    name: '鄉間稻田小路',
    shortTag: '3D 實景水田・栽進泥巴',
    trap: 'paddy',
    trapLabel: '泥巴稻田',
    trapCallout: '噗通！！',
    trapLines: ['我的白鞋變泥巴鞋！', '嘴裡都是稻田水！', '有青蛙跳我臉上！', '回家要被媽打死了！'],
    roadHalfWidth: 0.82,
    skyTop: '#0284C7',
    skyMid: '#38BDF8',
    skyBottom: '#FEF08A',
    roadDark: '#57534E',
    roadLight: '#65605A',
    edgeColor: '#A8A29E',
    sideBgA: '#4D7C0F',
    sideBgB: '#3F6212',
    accent: '#84CC16',
    isIndoor: false,
    obstacles: ['cart', 'cone'], // Wired poles are permanent fixtures in paddyLayout.
    items: ['frog', 'slipper', 'leaf', 'paper'],
  },
  ditch: {
    id: 'ditch',
    name: '開放式大水溝',
    shortTag: '跌進路邊水溝',
    trap: 'ditch',
    trapLabel: '開放大水溝',
    trapCallout: '跌水溝啦！',
    trapLines: ['我掉進水溝了啦！！', '鞋子卡在水溝裡！', '好臭喔救我上去！', '你這個真損友！！'],
    roadHalfWidth: 0.84,
    skyTop: '#334155',
    skyMid: '#64748B',
    skyBottom: '#CBD5E1',
    roadDark: '#475569',
    roadLight: '#526075',
    edgeColor: '#FACC15',
    sideBgA: '#1E293B',
    sideBgB: '#16202E',
    accent: '#14B8A6',
    isIndoor: false,
    obstacles: ['pole', 'scooter', 'cone', 'transformer'],
    items: ['slipper', 'boba', 'frog', 'paper'],
  },
  mrt: {
    id: 'mrt',
    name: '台北捷運通道',
    shortTag: '請勿推擠（反諷）',
    trap: 'mrt_wall',
    trapLabel: '月台警戒線',
    trapCallout: '逼逼警告！',
    trapLines: ['站務員在看了啦！', '廣播說請勿推擠欸！', '撞到牆超響的！'],
    roadHalfWidth: 0.92,
    skyTop: '#E2E8F0',
    skyMid: '#F1F5F9',
    skyBottom: '#CBD5E1',
    roadDark: '#D6DEE8',
    roadLight: '#E2E8F0',
    edgeColor: '#EAB308',
    sideBgA: '#1E3A8A',
    sideBgB: '#1D4ED8',
    accent: '#2563EB',
    isIndoor: true,
    bannerText: '請緊握扶手・切勿推擠',
    obstacles: ['pillar', 'pillar', 'pedestrian', 'stanchion'],
    items: ['easycard', 'boba', 'paper'],
  },
};

export const SCENE_LIST: readonly SceneConfig[] = [
  SCENES.street,
  SCENES.bush,
  SCENES.paddy,
  SCENES.ditch,
  SCENES.mrt,
];

export const TRASH_TALK_LINES: readonly string[] = [
  '你走好慢喔！',
  '抓不到我咧～',
  '這叫牛頓力學！',
  '剛那下很痛齁？',
  '借過啦別擋路！',
  '你媽叫你回家吃飯！',
  '走路不看路喔？',
  '哈哈你看看你！',
  '我只是不小心靠太近～',
  '再擠我試試看啊！',
];

export const LAUGH_TAUNT_LINES: readonly string[] = [
  '哈哈哈你跌超慘！',
  '笑死我了啦哈哈哈！',
  '欸你還好嗎哈哈哈！',
  '這摔得也太標準了吧！',
  '哈哈哈哈褲子髒了啦！',
  '走路看前面啦笑死！',
];

export const SCRAMBLE_UP_LINES: readonly string[] = [
  '好痛啦不要笑！！',
  '別笑了快拉我一把！',
  '褲子全髒了啦可惡！',
  '你給我等著瞧！！',
  '剛只是腳滑好嗎！',
];

export const TRICKS: readonly TrickSpec[] = [
  {
    kind: 'ufo',
    callerLine: '欸！那邊有飛碟！！',
    victimLine: '哪裡？！真的假的！',
    decoyTag: '快看那邊有飛碟！',
  },
  {
    kind: 'shoelace',
    callerLine: '欸你鞋帶掉了！',
    victimLine: '啊？我穿拖鞋欸…',
    decoyTag: '你鞋帶掉了啦！',
  },
  {
    kind: 'money',
    callerLine: '快看地上有一百塊！',
    victimLine: '一百塊在哪？！',
    decoyTag: '地上有 $100！',
  },
  {
    kind: 'roach',
    callerLine: '你背後有大蟑螂！！',
    victimLine: '啊啊啊在哪裡！！',
    decoyTag: '背後有會飛的蟑螂！',
  },
  {
    kind: 'teacher',
    callerLine: '教官在後面看你！！',
    victimLine: '慘了快站好！！',
    decoyTag: '教官正在看你！',
  },
];
