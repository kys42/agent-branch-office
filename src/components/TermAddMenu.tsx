import { useState } from 'react';
import { ChevronLeft, Folder, Home, SquareTerminal, Sparkles } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import {
  folderLabel,
  type TermAddItem,
  type TermAddOptions,
  type TermAddScope,
} from '../shared/term-add';
import { TermMenu, TermMenuItem } from './TermMenu';

/**
 * The terminal manager's "+" menu (#496): 새 에이전트 세션… and 빈 터미널, each with whether it can
 * be chosen and why not (TermManager decides through src/shared/term-add.ts). The header's
 * 빈 터미널 then lists the folders main offers. Only draws; Escape, a click outside or a choice
 * closes it.
 */
export function TermAddMenu({
  scope,
  anchor,
  items,
  options,
  onAgent,
  onShell,
  onClose,
}: {
  scope: TermAddScope;
  /** The "+" it was opened from: placed below it, focus given back on close. */
  anchor: HTMLElement | null;
  items: { agent: TermAddItem; shell: TermAddItem };
  options: TermAddOptions | null;
  onAgent: () => void;
  /** The header's: a folder chosen from the list; a group's: its own (null). */
  onShell: (cwd: string | null) => void;
  onClose: (refocus: boolean) => void;
}) {
  const { t } = useI18n();
  const a = t.shell.managerAdd;
  const [step, setStep] = useState<'menu' | 'folders'>('menu');
  const home = options?.home;
  return (
    <TermMenu
      anchor={anchor}
      label={step === 'folders' ? a.folders : a.menu}
      step={step}
      ready={JSON.stringify([items, options])}
      onBack={step === 'folders' ? () => setStep('menu') : undefined}
      onClose={onClose}
    >
      {step === 'menu' ? (
        <>
          <TermMenuItem
            id="agent"
            icon={Sparkles}
            label={a.agent}
            state={items.agent}
            title={a.agentTitle}
            onChoose={onAgent}
          />
          <TermMenuItem
            id="shell"
            icon={SquareTerminal}
            label={a.shell}
            state={items.shell}
            title={a.shellTitle}
            onChoose={() => (scope.at === 'header' ? setStep('folders') : onShell(null))}
          />
        </>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            className="term-add-item term-add-back"
            onClick={() => setStep('menu')}
          >
            <ChevronLeft size={13} aria-hidden />
            <span className="term-add-label">
              <span>{a.folders}</span>
            </span>
          </button>
          {(options?.folders ?? []).map((cwd) => (
            <TermMenuItem
              key={cwd}
              id={cwd}
              icon={cwd === home ? Home : Folder}
              label={folderLabel(cwd, home)}
              state={{ available: true, reason: '' }}
              title={cwd}
              onChoose={() => onShell(cwd)}
            />
          ))}
        </>
      )}
    </TermMenu>
  );
}
