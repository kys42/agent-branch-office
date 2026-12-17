import type { Messages } from '../en';

export const claudeDirs: Messages['claudeDirs'] = {
  title: '추가로 읽을 Claude 설정 폴더',
  body: 'CLAUDE_CONFIG_DIR를 바꿔 실행한 Claude Code의 세션도 읽을 폴더예요. 기본 폴더와 똑같이 읽어요.',
  empty: '없음: 기본 Claude 폴더만 읽어요.',
  folder: '폴더(절대 경로)',
  placeholder: '/path/to/claude-config',
  add: '폴더 추가',
  remove: (dir: string) => `${dir} 그만 읽기`,
  invalid: '폴더의 절대 경로를 넣어 주세요.',
  overlap: '기본 Claude 폴더이거나 그 안, 또는 이미 있는 폴더예요.',
  full: (max: number) => `폴더는 ${max}개까지예요.`,
  notRead:
    '이 대화는 지금 읽지 않는 Claude 폴더에 있어요. 이어가려면 설정 › 연결에서 그 폴더를 다시 추가하세요.',
};
