import {
  ArrowUp, ChevronDown, CircleAlert, Ellipsis, GitBranch, Mic, Monitor,
  Play, Plus, TriangleAlert, UserRound,
} from "lucide-react";

const artwork = {
  play: Play, git: GitBranch, monitor: Monitor, more: Ellipsis, attach: Plus,
  agent: UserRound, down: ChevronDown, mic: Mic, send: ArrowUp,
  error: CircleAlert, warning: TriangleAlert,
};

export function WorkbenchIcon({ name, size = 16 }: { name: keyof typeof artwork | "folderArt"; size?: number }) {
  const Glyph = name === "folderArt" ? null : artwork[name];
  return (
    <span aria-hidden="true" className="wb-icon" style={{ width: size }}>
      {Glyph ? <Glyph size={size} strokeWidth={name === "send" ? 2.6 : 1.8} /> : (
        <svg viewBox="0 0 120 96" fill="currentColor">
          <path opacity=".12" d="M14 71V27q0-9 9-9h22l9 9h38q9 0 9 9v35Z" />
          <path opacity=".22" d="M14 68l9-29q1-4 7-4h72q8 0 6 8l-8 29q-2 6-9 6H22q-11 0-8-10Z" />
          <path fill="var(--accent-solid)" d="M88 8q1 10 11 11-10 1-11 11-1-10-11-11 10-1 11-11Z" />
        </svg>
      )}
    </span>
  );
}
