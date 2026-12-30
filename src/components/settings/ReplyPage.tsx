import { useSettings } from './context';
import { Group, SwitchRow } from './rows';

/** Sending to a terminal and answering its prompts: each asks before it is first turned on. */
export function ReplyPage() {
  const { terminalSend, onTerminalSend, answers, onAnswers } = useSettings();
  return (
    <Group anchor="answers">
      {onTerminalSend && (
        <SwitchRow id="terminal-send" checked={terminalSend === true} onChange={onTerminalSend} />
      )}
      {answers && onAnswers && (
        <>
          <SwitchRow
            id="answer-questions"
            checked={answers.questions === 'on'}
            onChange={() => onAnswers('questions')}
          />
          <SwitchRow
            id="answer-permissions"
            checked={answers.permissions === 'on'}
            onChange={() => onAnswers('permissions')}
          />
        </>
      )}
    </Group>
  );
}
