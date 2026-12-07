// The two home screens. Grid: a banner for the selected app over a grid of every app.
// Carousel: the selected app's details large, over a row of cards where it widens.
import { useEffect, useState } from 'react';
import { bridge, type Game, type Tile } from './bridge';
import { focusEl, onHold, useTvKeys } from './focus';

export const ADD_ID = '__add';
const isFieldhouse = (t?: Tile) => !!t && /fieldhouse/i.test(t.name);
const ADD_TILE: Tile = { id: ADD_ID, kind: 'app', name: 'Add apps' };

/** StreamTV's mark: a TV with a play symbol. */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="23" fill="var(--accent)" />
      <rect x="18" y="24" width="64" height="44" rx="9" fill="none" stroke="#fff" strokeWidth="7" />
      <path d="M44 37 L58 46 L44 55 Z" fill="#fff" />
      <path d="M38 78 H62" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
    </svg>
  );
}

/** The bar across the top of home: name, how to get back here, and the time. */
export function TopBar({ homeKey }: { homeKey: string }) {
  return (
    <div className="topbar">
      <div className="brand">
        <Logo />
        <span>StreamTV</span>
      </div>
      <div className="topbar-right">
        <span className="home-chip">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><path d="M3 11 12 4l9 7v9H3z" /></svg>
          Home anytime: {homeKey}
        </span>
        <Clock />
      </div>
    </div>
  );
}

export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(t);
  }, []);
  return <span className="clock">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>;
}

/** What a tile shows: the app's icon on its colour, or its name when there's no icon. */
export function TileArt({ tile, big }: { tile: Tile; big?: boolean }) {
  if (tile.id === ADD_ID) return <span className="tile-plus">+</span>;
  return (
    <>
      {tile.icon ? <img className="tile-icon" src={tile.icon} alt="" draggable={false} /> : <span className={big ? 'tile-name big' : 'tile-name'}>{tile.name}</span>}
      {tile.kind === 'web' && <span className="web-dot" title="Website" />}
    </>
  );
}

export function tileStyle(tile?: Tile) {
  if (!tile || tile.id === ADD_ID) return undefined;
  return { background: tile.color || 'var(--surface-2)' };
}

function kindOf(tile?: Tile): string {
  if (!tile) return '';
  if (tile.id === ADD_ID) return 'StreamTV';
  return tile.kind === 'web' ? 'Website' : 'Windows app';
}

function subOf(tile: Tile | undefined, games: Game[] | null): string {
  if (!tile) return '';
  if (tile.id === ADD_ID) return 'Installed apps or streaming websites';
  if (isFieldhouse(tile) && games?.length) {
    const live = games.filter((g) => g.live);
    const list = (live.length ? live : games).slice(0, 2).map((g) => g.title).join(' · ');
    return live.length ? `${live.length} live now: ${list}` : `Coming up: ${list}`;
  }
  if (tile.kind === 'web') {
    try {
      const u = new URL(tile.url!);
      return /^https?:$/.test(u.protocol) ? `${u.hostname.replace(/^www\./, '')} · opens full screen` : 'Opens its app';
    } catch {
      return 'Opens full screen';
    }
  }
  return 'Installed on this PC';
}

/** Fieldhouse's live and upcoming games, refreshed every two minutes while it's selected. */
function useGames(on: boolean): Game[] | null {
  const [games, setGames] = useState<Game[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const load = () => bridge.games().then((g) => alive && setGames(g)).catch(() => {});
    load();
    const t = setInterval(load, 120000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [on]);
  return games;
}

export type HomeProps = {
  tiles: Tile[];
  focusId: string | null;
  moving: string | null;
  homeKey: string;
  setFocusId: (id: string) => void;
  onOpen: (tile: Tile) => void;
  onOptions: (tile: Tile) => void;
};

function Hero({ tile }: { tile?: Tile }) {
  const games = useGames(isFieldhouse(tile));
  const add = tile?.id === ADD_ID;
  return (
    <div className="hero" style={add ? { background: 'var(--accent)' } : tileStyle(tile)}>
      <div className="hero-art">{tile && <TileArt tile={tile} big />}</div>
      <div className="hero-text">
        <div className="kind">{kindOf(tile)}</div>
        <div className="hero-name">{tile?.name}</div>
        <div className="hero-sub">{subOf(tile, games)}</div>
      </div>
      <div className="ok-pill">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z" /></svg>
        OK to open
      </div>
    </div>
  );
}

export function GridHome(props: HomeProps) {
  const all = props.moving ? props.tiles : [...props.tiles, ADD_TILE];
  const focused = all.find((t) => t.id === props.focusId) ?? all[0];
  // Coming home: focus the app that was focused last, else the first one.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(`.grid [data-id="${CSS.escape(props.focusId ?? '')}"]`) ?? document.querySelector<HTMLElement>('.grid .tile');
    focusEl(el);
  }, []);
  return (
    <div className="home grid-home">
      <TopBar homeKey={props.homeKey} />
      <Hero tile={focused} />
      <div className="section-head">Your apps</div>
      <div className="grid">
        {all.map((t) => (
          <div key={t.id} className={`tile-cell${t.id === props.moving ? ' moving' : ''}${t.id === focused?.id ? ' on' : ''}`}>
            <button
              data-tv=""
              data-id={t.id}
              className={t.id === ADD_ID ? 'tile add' : 'tile'}
              style={tileStyle(t)}
              aria-label={t.name}
              onFocus={() => props.setFocusId(t.id)}
              onClick={() => !props.moving && props.onOpen(t)}
              {...(t.id === ADD_ID ? {} : onHold(() => props.onOptions(t)))}
            >
              <TileArt tile={t} />
            </button>
            <div className="tile-label">{t.name}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CarouselHome(props: HomeProps) {
  const all = props.moving ? props.tiles : [...props.tiles, ADD_TILE];
  const n = all.length;
  const index = Math.max(0, all.findIndex((t) => t.id === props.focusId));
  const go = (i: number) => props.setFocusId(all[(i + n) % n].id);
  const cur = all[index];
  const games = useGames(isFieldhouse(cur));
  // The row moves itself; only the selected (first, wide) card takes focus.
  useTvKeys((k) => {
    // Not while the Menu or another overlay is open over it.
    if (props.moving || document.querySelector('[data-tv-layer]')) return;
    if (k === 'left') go(index - 1);
    else if (k === 'right') go(index + 1);
    else if (k === 'up' || k === 'down') return true;
    else return;
    return true;
  });
  useEffect(() => {
    focusEl(document.querySelector<HTMLElement>('.strip .card.on'));
  }, [index, n]);
  const shown = Math.min(n, 6);
  return (
    <div className="home carousel-home">
      <div className="glow" style={cur?.id === ADD_ID ? { background: 'var(--accent)' } : tileStyle(cur)} />
      <TopBar homeKey={props.homeKey} />
      <div className="details">
        <div className="kind">{kindOf(cur)}</div>
        <div className="details-name">{cur?.name}</div>
        <div className="details-sub">{subOf(cur, games)}</div>
        <div className="details-actions">
          <span className="ok-pill">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z" /></svg>
            {props.moving ? 'OK to put it here' : 'OK to open'}
          </span>
          <span className="soft-pill">{props.moving ? '◀ ▶ Move' : 'Hold OK to move or remove'}</span>
        </div>
      </div>
      <div className="strip">
        {Array.from({ length: shown }, (_, off) => {
          const t = all[(index + off) % n];
          const on = off === 0;
          return (
            <button
              key={`${t.id}-${off}`}
              data-tv={on ? '' : undefined}
              tabIndex={on ? 0 : -1}
              className={`card${on ? ' on' : ''}${on && props.moving ? ' moving' : ''}${t.id === ADD_ID ? ' add' : ''}`}
              style={tileStyle(t)}
              aria-label={t.name}
              onClick={() => (on ? !props.moving && props.onOpen(t) : go(index + off))}
              {...(on && t.id !== ADD_ID ? onHold(() => props.onOptions(t)) : {})}
            >
              <TileArt tile={t} big={on} />
            </button>
          );
        })}
      </div>
      <div className="dots">
        {all.map((t, i) => (
          <span key={t.id} className={i === index ? 'dot on' : 'dot'} />
        ))}
      </div>
    </div>
  );
}
