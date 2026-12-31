import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { Refusal } from '../engine/api.ts';
import { isKey, type Key, refusal, useSay } from './language.ts';
import { go } from './route.ts';

const paths = {
  chat: 'M4 5h16v11H9l-5 4z',
  phone: 'M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zM11 18h2',
  people: 'M8 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20c0-4 3-6 6-6s6 2 6 6M16 11a3 3 0 100-6M17 14c3 0 5 2 5 6',
  me: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-5 4-7 8-7s8 2 8 7',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7',
  reply: 'M10 6l-6 6 6 6M4 12h9c4 0 7 2 7 7',
  pen: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  down: 'M5 9l7 7 7-7',
  mic: 'M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM5 11a7 7 0 0014 0M12 18v3',
  send: 'M4 12l16-8-6 16-3-7z',
  clip: 'M20 11l-8 8a5 5 0 01-7-7l9-9a3.5 3.5 0 015 5l-9 9a2 2 0 01-3-3l8-8',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3',
  bell: 'M18 16v-5a6 6 0 10-12 0v5l-2 2h16zM10 21h4',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  check: 'M5 12l5 5 9-10',
  seen: 'M2 12l4 5 8-10M10 16l1 1 9-10',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  off: 'M3 3l18 18M5 12a10 10 0 013-2M2 8a15 15 0 014-2M12 6c4 0 7 1 10 3M12 19h.01M9 16a4 4 0 016 0',
  link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
  laptop: 'M5 5h14v10H5zM2 19h20',
  key: 'M8 16a4 4 0 100-8 4 4 0 000 8zM12 12h9v4M17 12v3',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  wink: 'M12 21a9 9 0 100-18 9 9 0 000 18zM8 10v1M14 10.5h3M8 15c2 2 6 2 8 0',
  close: 'M6 6l12 12M18 6L6 18',
  star: 'M12 4l2.4 5.2 5.6.7-4.2 3.8 1.1 5.6L12 16.500l-4.900 2.800 1.100-5.600L4 9.900l5.600-.7z',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  flag: 'M6 21V4h12l-3 4.500 3 4.500H6',
  mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6',
  call: 'M6 3h3l2 5-2.500 2a12 12 0 005.500 5.500l2-2.500 5 2v3a3 3 0 01-3 3A15 15 0 013 6a3 3 0 013-3z',
  hang: 'M3 14c0-3 4-6 9-6s9 3 9 6v2l-5 1-1-4H9l-1 4-5-1z',
  camera: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  screen: 'M3 5h18v12H3zM8 21h8M12 14V8M9 11l3-3 3 3',
  small: 'M20 4l-7 7M13 6v5h5M4 20l7-7M11 18v-5H6',
  micOff:
    'M3 3l18 18M9 9v2a3 3 0 004.500 2.600M15 11V6a3 3 0 00-6 0M5 11a7 7 0 0011 5.700M19 11a7 7 0 01-.6 2.800M12 18v3',
  cameraOff: 'M3 3l18 18M7 6H3v12h12v-4M11 6h4v4l6-3v10',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5',
  poll: 'M5 20V10M12 20V4M19 20v-7',
  warn: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  out: 'M10 4H5v16h5M14 8l5 4-5 4M19 12H9',
  shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
};
export type IconName = keyof typeof paths;

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg className={`icon icon-${name}`} aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
    <path d={paths[name]} />
  </svg>
);

export const Logo = ({ size = 48 }: { size?: number }) => <img src="/logo.svg" alt="" width={size} height={size} />;

const colours = ['#FF7E6B', '#8DBCF5', '#7ED3A2', '#CF9BE3', '#F6C878'];
const first = (name: string) => [...new Intl.Segmenter().segment(name.trim() || '?')][0].segment.toUpperCase();

/** A photo, or the first letter on a colour that stays the same for each person. */
export function Avatar({
  id,
  name,
  photo,
  isGroup = false,
  size = 48,
  isOnline = false,
}: {
  id: number;
  name: string;
  photo?: string | null;
  isGroup?: boolean;
  size?: number;
  isOnline?: boolean;
}) {
  const [isMissing, setMissing] = useState(false);
  useEffect(() => setMissing(false), [photo]);
  const src = `/api/${isGroup ? 'chats' : 'people'}/${id}/photo?v=${encodeURIComponent(photo ?? '')}`;
  return (
    <span
      className={`avatar blob-${id % 3}`}
      style={{ width: size, height: size, fontSize: size * 0.4, background: colours[id % 5] }}
      aria-hidden="true"
    >
      {photo && !isMissing ? <img src={src} alt="" onError={() => setMissing(true)} /> : first(name)}
      {isOnline && <i className="online" />}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'main' | 'plain' | 'danger' | 'quiet';
  isSmall?: boolean;
  icon?: IconName;
};

/** While its work runs it cannot be pressed again, and a failure is said aloud. */
export function Button({
  kind = 'plain',
  isSmall,
  icon,
  children,
  onClick,
  className = '',
  disabled,
  ...rest
}: Omit<ButtonProps, 'onClick'> & { onClick?: (event: MouseEvent) => unknown }) {
  const [isBusy, setBusy] = useState(false);
  const toast = useToast();
  const press = async (event: MouseEvent) => {
    const work = onClick?.(event);
    if (!(work instanceof Promise)) return;
    setBusy(true);
    await work.catch(toast.refused);
    setBusy(false);
  };
  return (
    <button
      type="button"
      className={`button ${kind} ${isSmall ? 'small' : ''} ${className}`}
      disabled={disabled || isBusy}
      aria-busy={isBusy}
      onClick={press}
      {...rest}
    >
      {icon && <Icon name={icon} size={20} />}
      {children}
    </button>
  );
}

export const IconButton = ({
  name,
  label,
  className = '',
  size,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'name'> & { name: IconName; label: string; size?: number }) => (
  <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...rest}>
    <Icon name={name} size={size} />
  </button>
);

export const Link = ({
  to,
  children,
  className,
  label,
  isInstead,
  isOn,
}: {
  to: string;
  children: ReactNode;
  className?: string;
  label?: string;
  isInstead?: boolean;
  isOn?: boolean;
}) => (
  <a
    href={to}
    className={className}
    aria-label={label}
    aria-current={isOn ? 'page' : undefined}
    onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      go(to, isInstead);
    }}
  >
    {children}
  </a>
);

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: ReactNode;
  error?: string;
  isLabelHidden?: boolean;
};

export function Field({ label, hint, error, isLabelHidden, ...rest }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={isLabelHidden ? 'sr' : ''}>
        {label}
      </label>
      <input
        id={id}
        aria-invalid={!!error}
        aria-describedby={`${id}-hint`}
        placeholder={isLabelHidden ? label : undefined}
        {...rest}
      />
      <span id={`${id}-hint`} className={error ? 'error' : 'hint'} role={error ? 'alert' : undefined}>
        {error ?? hint}
      </span>
    </div>
  );
}

export function Choose<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => unknown;
}) {
  const id = useId();
  return (
    <div className="line">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Switch({
  label,
  hint,
  isOn,
  onChange,
}: {
  label: string;
  hint?: string;
  isOn: boolean;
  onChange: (isOn: boolean) => unknown;
}) {
  const id = useId();
  return (
    <div className="line">
      <label htmlFor={id}>
        {label}
        {hint && <small>{hint}</small>}
      </label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={isOn}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}

/** A form that shows each refusal at its field, or below when it belongs to none. */
export function useForm(work: (values: Record<string, string>) => Promise<unknown>) {
  const say = useSay();
  const [problem, setProblem] = useState<{ fields: Record<string, string>; text?: string }>({ fields: {} });
  const [isBusy, setBusy] = useState(false);
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isBusy) return;
    setBusy(true);
    setProblem({ fields: {} });
    try {
      await work(Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>);
    } catch (error) {
      const { code = 'other', fields = {} } = error as Refusal;
      const words = Object.entries(fields).map(([name, why]) => [
        name,
        say(isKey(`f_${why}`) ? (`f_${why}` as Key) : 'f_other'),
      ]);
      setProblem({ fields: Object.fromEntries(words), text: words.length ? undefined : refusal(say, code) });
    }
    setBusy(false);
  };
  const refused = problem.text && (
    <p className="error" role="alert">
      {problem.text}
    </p>
  );
  return { submit, isBusy, fields: problem.fields, refused };
}

export function Dialog({
  title,
  children,
  onClose,
  className = '',
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const say = useSay();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <div className="dialog">
        <header>
          <h2 id={id}>{title}</h2>
          <IconButton name="close" label={say('close')} onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  );
}

export interface Choice {
  label: string;
  icon?: IconName;
  isDanger?: boolean;
  run: () => unknown;
}

/** A list of actions next to its button. Arrows move in it, Escape closes it. */
export function Menu({
  label,
  choices,
  extra,
  onClose,
  at,
}: {
  label: string;
  choices: Choice[];
  extra?: ReactNode;
  onClose: () => void;
  at: DOMRect;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  useEffect(() => {
    const menu = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    const { width, height } = menu.getBoundingClientRect();
    const isRight = document.dir === 'rtl' ? at.left + width < innerWidth - 8 : at.right - width < 8;
    const left = isRight ? at.left : at.right - width;
    const below = at.bottom + 4;
    menu.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
    menu.style.top = `${below + height < innerHeight - 8 ? below : Math.max(8, at.top - height - 4)}px`;
    menu.querySelector('button')?.focus();
    const away = (event: Event) => !menu.contains(event.target as Node) && onClose();
    document.addEventListener('pointerdown', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      if (document.activeElement === document.body || menu.contains(document.activeElement)) before?.focus();
    };
  }, []);
  const move = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      return onClose();
    }
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const all = [...ref.current!.querySelectorAll('button')];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + by + all.length) % all.length].focus();
  };
  return (
    <div className="menu" ref={ref} role="menu" aria-label={label} onKeyDown={move}>
      {extra}
      {choices.map(({ label: text, icon, isDanger, run }) => (
        <button
          key={text}
          type="button"
          role="menuitem"
          className={isDanger ? 'danger' : ''}
          onClick={() => {
            onClose();
            void Promise.resolve(run()).catch(toast.refused);
          }}
        >
          {icon && <Icon name={icon} size={20} />}
          {text}
        </button>
      ))}
    </div>
  );
}

export function MenuButton({ label, choices, name = 'more' }: { label: string; choices: Choice[]; name?: IconName }) {
  const [at, setAt] = useState<DOMRect>();
  return (
    <>
      <IconButton
        name={name}
        label={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(event) => setAt(event.currentTarget.getBoundingClientRect())}
      />
      {at && <Menu label={label} choices={choices} at={at} onClose={() => setAt(undefined)} />}
    </>
  );
}

// ---- Short words at the bottom, and questions before something that cannot be undone

let show: (text: string) => void = () => undefined;
let ask: (question: Question) => void = () => undefined;
interface Question {
  text: string;
  yes: string;
  isDanger: boolean;
  done: (isYes: boolean) => void;
}

export function Messages() {
  const say = useSay();
  const [text, setText] = useState('');
  const [question, setQuestion] = useState<Question>();
  useEffect(() => {
    show = setText;
    ask = setQuestion;
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setText(''), 5000);
    return () => clearTimeout(timer);
  }, [text]);
  // On top of everything, also of a call or a question.
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!text) return;
    line.current!.hidePopover();
    line.current!.showPopover();
  }, [text]);
  const answer = (isYes: boolean) => {
    question!.done(isYes);
    setQuestion(undefined);
  };
  return (
    <>
      <div className="toast" role="status" ref={line} popover="manual" data-on={!!text}>
        {text}
      </div>
      {question && (
        <Dialog title={question.yes} onClose={() => answer(false)}>
          <p>{question.text}</p>
          <div className="buttons">
            <Button kind={question.isDanger ? 'danger' : 'main'} onClick={() => answer(true)}>
              {question.yes}
            </Button>
            <Button onClick={() => answer(false)}>{say('cancel')}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function useToast() {
  const say = useSay();
  return {
    tell: (text: string) => show(text),
    refused: useCallback((error: unknown) => show(refusal(say, (error as Refusal)?.code ?? 'other')), [say]),
  };
}
export const useAsk =
  () =>
  (text: string, yes: string, isDanger = true) =>
    new Promise<boolean>((done) => ask({ text, yes, isDanger, done }));

export function useCopy() {
  const say = useSay();
  return async (text: string) => {
    await navigator.clipboard.writeText(text);
    show(say('copied'));
  };
}
