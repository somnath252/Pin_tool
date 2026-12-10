import type { MediaType } from './types';

export interface ShowcaseAssetMeta {
  key: 'video' | 'image' | 'gif' | 'board';
  sampleUrl: string;
  pinId: string;
  mediaType: MediaType;
  title: string;
  creator: string;
  boardName: string;
  thumbnailAsset: string;
  items: Array<{
    type: 'video' | 'image' | 'gif';
    label: string;
    width: number;
    height: number;
    ext: 'mp4' | 'jpg' | 'gif';
    approx_bytes: number;
    direct_url: string;
    localAssetFile: string;
    duration_sec?: number;
    pin_id?: string;
    title?: string;
    creator?: string;
    thumbnailAsset?: string;
  }>;
}

export const BACKDROP_IMAGE_PATH = '/src/assets/images/rose_glass_backdrop_1796742027195.jpg';

const ASSET_CERAMIC = 'pin_ceramic_studio_1796735858586.jpg';
const ASSET_TERRACOTTA = 'pin_terracotta_vase_1796735939097.jpg';
const ASSET_ESPRESSO = 'pin_espresso_pour_1796735888983.jpg';
const ASSET_BOTANICAL = 'pin_botanical_glass_1796735868633.jpg';

export const SHOWCASE_PINS: Record<'video' | 'image' | 'gif' | 'board', ShowcaseAssetMeta> = {
  video: {
    key: 'video',
    sampleUrl: 'https://www.pinterest.com/pin/894231094812/',
    pinId: '894231094812',
    mediaType: 'video',
    title: 'Sunlit Minimalist Ceramic Studio Tour',
    creator: '@atelier_clay',
    boardName: 'Ceramic Studio Reels',
    thumbnailAsset: `/src/assets/images/${ASSET_CERAMIC}`,
    items: [
      {
        type: 'video',
        label: '1080p Full HD Video (Direct)',
        width: 1080,
        height: 1920,
        ext: 'mp4',
        approx_bytes: 18_420_112,
        direct_url: 'https://v1.pinimg.com/videos/mc/720p/89/42/31/894231094812_1080w.mp4',
        localAssetFile: ASSET_CERAMIC,
        duration_sec: 28,
      },
      {
        type: 'video',
        label: '720p Standard Video (Direct)',
        width: 720,
        height: 1280,
        ext: 'mp4',
        approx_bytes: 9_640_820,
        direct_url: 'https://v1.pinimg.com/videos/mc/720p/89/42/31/894231094812_720w.mp4',
        localAssetFile: ASSET_CERAMIC,
        duration_sec: 28,
      },
      {
        type: 'image',
        label: 'Original Cover Image',
        width: 1080,
        height: 1440,
        ext: 'jpg',
        approx_bytes: 1_842_300,
        direct_url: 'https://i.pinimg.com/originals/89/42/31/894231094812.jpg',
        localAssetFile: ASSET_CERAMIC,
      },
      {
        type: 'gif',
        label: 'Animated Preview Loop',
        width: 720,
        height: 960,
        ext: 'gif',
        approx_bytes: 4_120_500,
        direct_url: 'https://i.pinimg.com/originals/89/42/31/894231094812_loop.gif',
        localAssetFile: ASSET_CERAMIC,
      },
    ],
  },
  image: {
    key: 'image',
    sampleUrl: 'https://www.pinterest.com/pin/551904281902/',
    pinId: '551904281902',
    mediaType: 'image',
    title: 'Warm Terracotta Vase & Linen Table Styling',
    creator: '@nordic_hearth',
    boardName: 'Warm Interior Palettes',
    thumbnailAsset: `/src/assets/images/${ASSET_TERRACOTTA}`,
    items: [
      {
        type: 'image',
        label: 'Original 2K Resolution JPG',
        width: 2048,
        height: 2730,
        ext: 'jpg',
        approx_bytes: 3_412_900,
        direct_url: 'https://i.pinimg.com/originals/55/19/04/551904281902.jpg',
        localAssetFile: ASSET_TERRACOTTA,
      },
      {
        type: 'image',
        label: '736w Standard Web JPG',
        width: 736,
        height: 981,
        ext: 'jpg',
        approx_bytes: 482_120,
        direct_url: 'https://i.pinimg.com/736x/55/19/04/551904281902.jpg',
        localAssetFile: ASSET_TERRACOTTA,
      },
      {
        type: 'image',
        label: '474w Compact Preview JPG',
        width: 474,
        height: 632,
        ext: 'jpg',
        approx_bytes: 214_600,
        direct_url: 'https://i.pinimg.com/474x/55/19/04/551904281902.jpg',
        localAssetFile: ASSET_TERRACOTTA,
      },
    ],
  },
  gif: {
    key: 'gif',
    sampleUrl: 'https://pin.it/4k9LmQx',
    pinId: '774109825304',
    mediaType: 'gif',
    title: 'Morning Espresso Crema Pour Loop',
    creator: '@roast_journal',
    boardName: 'Kinetic Cafe Loops',
    thumbnailAsset: `/src/assets/images/${ASSET_ESPRESSO}`,
    items: [
      {
        type: 'gif',
        label: 'Original Animated GIF (60 fps)',
        width: 720,
        height: 960,
        ext: 'gif',
        approx_bytes: 6_284_410,
        direct_url: 'https://i.pinimg.com/originals/77/41/09/774109825304.gif',
        localAssetFile: ASSET_ESPRESSO,
      },
      {
        type: 'video',
        label: '720p MP4 Optimized Loop',
        width: 720,
        height: 960,
        ext: 'mp4',
        approx_bytes: 1_920_400,
        direct_url: 'https://v1.pinimg.com/videos/mc/720p/77/41/09/774109825304_720w.mp4',
        localAssetFile: ASSET_ESPRESSO,
        duration_sec: 8,
      },
      {
        type: 'image',
        label: 'Still Keyframe JPG',
        width: 1080,
        height: 1440,
        ext: 'jpg',
        approx_bytes: 942_100,
        direct_url: 'https://i.pinimg.com/originals/77/41/09/774109825304.jpg',
        localAssetFile: ASSET_ESPRESSO,
      },
    ],
  },
  board: {
    key: 'board',
    sampleUrl: 'https://www.pinterest.com/atelier_clay/architectural-light-study/',
    pinId: 'atelier_clay/architectural-light-study',
    mediaType: 'board',
    title: 'Architectural Light & Craft Study',
    creator: '@atelier_clay',
    boardName: '4 public pins · Zero-disk ZIP ready',
    thumbnailAsset: `/src/assets/images/${ASSET_BOTANICAL}`,
    items: [
      {
        type: 'image',
        label: 'Original JPG · 1080 × 1440',
        width: 1080,
        height: 1440,
        ext: 'jpg',
        approx_bytes: 1_842_300,
        direct_url: 'https://i.pinimg.com/originals/89/42/31/894231094812.jpg',
        localAssetFile: ASSET_CERAMIC,
        pin_id: '894231094812',
        title: 'Sunlit Minimalist Ceramic Studio',
        creator: '@atelier_clay',
        thumbnailAsset: `/src/assets/images/${ASSET_CERAMIC}`,
      },
      {
        type: 'image',
        label: 'Original JPG · 2048 × 2730',
        width: 2048,
        height: 2730,
        ext: 'jpg',
        approx_bytes: 3_412_900,
        direct_url: 'https://i.pinimg.com/originals/55/19/04/551904281902.jpg',
        localAssetFile: ASSET_TERRACOTTA,
        pin_id: '551904281902',
        title: 'Terracotta Vase & Linen Table',
        creator: '@nordic_hearth',
        thumbnailAsset: `/src/assets/images/${ASSET_TERRACOTTA}`,
      },
      {
        type: 'gif',
        label: 'Animated GIF · 720 × 960',
        width: 720,
        height: 960,
        ext: 'gif',
        approx_bytes: 6_284_410,
        direct_url: 'https://i.pinimg.com/originals/77/41/09/774109825304.gif',
        localAssetFile: ASSET_ESPRESSO,
        pin_id: '774109825304',
        title: 'Morning Espresso Crema Pour',
        creator: '@roast_journal',
        thumbnailAsset: `/src/assets/images/${ASSET_ESPRESSO}`,
      },
      {
        type: 'image',
        label: 'Original JPG · 1600 × 2133',
        width: 1600,
        height: 2133,
        ext: 'jpg',
        approx_bytes: 2_690_120,
        direct_url: 'https://i.pinimg.com/originals/31/88/52/318852409117.jpg',
        localAssetFile: ASSET_BOTANICAL,
        pin_id: '318852409117',
        title: 'Botanical Glasshouse Conservatory',
        creator: '@verre_botanica',
        thumbnailAsset: `/src/assets/images/${ASSET_BOTANICAL}`,
      },
    ],
  },
};

export function findShowcaseByPinIdOrCode(
  pinId?: string,
  shortCode?: string,
  username?: string,
  boardSlug?: string
): ShowcaseAssetMeta | null {
  if (pinId) {
    for (const entry of Object.values(SHOWCASE_PINS)) {
      if (entry.pinId === pinId) return entry;
    }
  }
  if (shortCode && shortCode.toLowerCase() === '4k9lmqx') {
    return SHOWCASE_PINS.gif;
  }
  if (
    username?.toLowerCase() === 'atelier_clay' &&
    boardSlug?.toLowerCase() === 'architectural-light-study'
  ) {
    return SHOWCASE_PINS.board;
  }
  return null;
}
