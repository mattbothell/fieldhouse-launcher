// The remote keyboard: opens over any app (Browser Search on the remote, or Ctrl+Shift+K)
// so text can be typed with the arrows and OK. Done hands the screen back to that app and
// types the text into whatever box has its cursor (electron/input-helper.ps1 does that).
// It runs in its own see-through window; see openKeyboard in electron/main.mjs.
import { useEffect, useRef, useState } from 'react';
import { bridge, type KeyboardLayout } from './bridge';
import { focusEl, setTextSink, useTvKeys } from './focus';
import { Logo } from './Home';

// Two layouts, picked in the Menu (Pop-up keyboard): A to Z, or like a computer keyboard.
const ABC = ['abcdefghijklm', 'nopqrstuvwxyz', '1234567890.-@'];
const QWERTY = ['1234567890', 'qwertyuiop', 'asdfghjkl@', 'zxcvbnm.-_'];
const SYMBOLS = ['!#$%&*+=?/:;_', '()[]{}<>,\'"~^', '1234567890.-@'];

export function KeyboardOverlay() {
  const [appName, setAppName] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [upper, setUpper] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const [layout, setLayout] = useState<KeyboardLayout>('abc');
  const valueRef = useRef(value);
  valueRef.current = value;
  const open = appName !== null;

  useEffect(
    () =>
      bridge.onKeyboardOpen((name, kind) => {
        setLayout(kind === 'qwerty' ? 'qwerty' : 'abc');
        setValue('');
        setUpper(false);
        setSymbols(false);
        setAppName(name);
      }),
    [],
  );

  // Each time it opens, start on A (or Q).
  useEffect(() => {
    if (open) setTimeout(() => focusEl(document.querySelector<HTMLElement>('[data-kb-start]') ?? document.querySelector<HTMLElement>('.kb-key')), 30);
  }, [open, appName]);

  // A real keyboard types in too. Backspace deletes, or cancels when there's nothing left
  // (some IR receivers send Backspace for the remote's Back button).
  useEffect(() => {
    if (!open) return;
    setTextSink((k) => {
      if (k === 'Backspace') {
        if (!valueRef.current) return false;
        setValue((v) => v.slice(0, -1));
        return true;
      }
      setValue((v) => v + k);
      return true;
    });
    return () => setTextSink(null);
  }, [open]);

  const cancel = () => {
    setAppName(null);
    bridge.keyboardCancel();
  };
  const done = () => {
    setAppName(null);
    bridge.keyboardDone(valueRef.current);
  };

  useTvKeys((k) => {
    if (k === 'back') {
      cancel();
      return true;
    }
  }, open);

  if (!open) return null;
  const rows = symbols ? SYMBOLS : layout === 'qwerty' ? QWERTY : ABC;
  const start = layout === 'qwerty' ? 'q' : 'a';
  const add = (c: string) => setValue((v) => v + c);
  const shortName = appName.length > 40 ? `${appName.slice(0, 38)}…` : appName;

  return (
    <div className="kb-screen">
      <div className="kb-panel">
        <div className="kb-head">
          <div className="kb-target">
            <Logo size={28} />
            <span className="kb-label">Typing into</span>
            <span className="kb-app">{shortName}</span>
          </div>
          <div className="kb-help">Arrows move · OK types a key · Back cancels</div>
        </div>
        <div className="kb-value">
          <span>{value}</span>
          <span className="kb-caret" />
          {!value && <span className="kb-placeholder">Type your search</span>}
        </div>
        <div className="kb-rows">
          {rows.map((row, r) => (
            <div key={r} className="kb-row">
              {[...row].map((c) => {
                const ch = upper && !symbols ? c.toUpperCase() : c;
                return (
                  <button key={c} data-tv="" {...(!symbols && c === start ? { 'data-kb-start': '' } : {})} className="kb-key" onClick={() => add(ch)}>
                    {ch}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="kb-row">
          {!symbols && (
            <button data-tv="" className="kb-key wide" style={{ width: '12rem' }} onClick={() => setUpper(!upper)}>
              {upper ? '⇧ ABC' : '⇧ abc'}
            </button>
          )}
          <button data-tv="" className="kb-key wide" style={{ width: '9.6rem' }} onClick={() => setSymbols(!symbols)}>
            {symbols ? 'abc' : '#+='}
          </button>
          <button data-tv="" className="kb-key wide" style={{ width: '30rem' }} onClick={() => add(' ')}>Space</button>
          <button data-tv="" className="kb-key wide" style={{ width: '13rem' }} onClick={() => setValue((v) => v.slice(0, -1))}>⌫ Delete</button>
          <button data-tv="" className="kb-key wide" style={{ width: '10rem' }} onClick={() => setValue('')}>Clear</button>
          <button data-tv="" className="kb-key wide done" style={{ width: '25rem' }} onClick={done}>
            Done · type into {shortName.length > 14 ? 'app' : shortName}
          </button>
        </div>
      </div>
    </div>
  );
}
