import type { Messages } from '../en';

export const claudeDirs: Messages['claudeDirs'] = {
  empty: '없음: 기본 Claude 폴더만 읽어요.',
  folder: '폴더(절대 경로)',
  placeholder: '/path/to/claude-config',
  add: '폴더 추가',
  remove: (dir: string) => `${dir} 그만 읽기`,
  invalid: '폴더의 절대 경로를 넣어 주세요.',
  overlap: '기본 Claude 폴더이거나 그 안, 또는 이미 있는 폴더예요.',
  full: (max: number) => `폴더는 ${max}개까지예요.`,
  notRead:
    '이 대화는 지금 읽지 않는 Claude 폴더에 있어요. 이어가려면 설정 › 도구와 기록에서 그 폴더를 다시 추가하세요.',
};
