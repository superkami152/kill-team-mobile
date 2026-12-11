/**
 * Ploys and strategic gambits: tap to read, then choose to use.
 *
 * A gambit button used to spend the gambit on the first tap, so the only way to find out what
 * one did was to play it. Now a tap opens the printed rule (the card you would read at the
 * table) with a Use button under it, and nothing is spent until that button is pressed. A
 * ploy you cannot use right now can still be opened and read; the sheet says why it is not
 * available.
 */
import { createPortal } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { IconBack } from '../icons.tsx';

export interface PloyChoice {
  id: string;
  name: string;
  /** Command point cost, when it has one. */
  cp?: number | undefined;
  /** The printed rule. */
  text: string;
  /** Set when it cannot be used right now (it can still be read). */
  blockedReason?: string | undefined;
}

const titleCase = (s: string): string =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s:-])\S/g, (m) => m.toUpperCase()) : s;

const costLabel = (cp: number | undefined): string => (typeof cp === 'number' && cp > 0 ? ` · ${cp}CP` : '');

export function PloyPicker({
  heading,
  kind,
  items,
  onUse,
}: {
  heading: string;
  /** "Strategic gambit" or "Firefight ploy": shown on the card. */
  kind: string;
  items: PloyChoice[];
  onUse: (id: string) => void;
}) {
  const [openId, setOpenId] = useState<string | undefined>(undefined);
  const open = items.find((i) => i.id === openId);
  // The list changes under an open card (the opponent's AI, a CP change): close it if its
  // ploy is gone rather than leave a card for something that is no longer offered.
  useEffect(() => {
    if (openId && !open) setOpenId(undefined);
  }, [openId, open]);

  return (
    <div class="actions ploy-picker">
      <p class="section-title">{heading}</p>
      <p class="dim ploy-hint">Tap one to read it. Nothing is spent until you press Use.</p>
      {items.map((p) => (
        <button
          key={p.id}
          class={p.blockedReason ? 'is-blocked' : undefined}
          aria-label={`Read ${titleCase(p.name)}`}
          aria-haspopup="dialog"
          onClick={() => setOpenId(p.id)}
        >
          <span style={{ flex: 1, textAlign: 'left', minWidth: 0 }}>
            <span class="entry-name">
              {titleCase(p.name)}
              {costLabel(p.cp)}
            </span>
            <span class={`entry-meta${p.blockedReason ? ' why' : ''}`}>{p.blockedReason ?? p.text}</span>
          </span>
        </button>
      ))}
      {open &&
        createPortal(
          <PloySheet
            ploy={open}
            kind={kind}
            onClose={() => setOpenId(undefined)}
            onUse={() => {
              setOpenId(undefined);
              onUse(open.id);
            }}
          />,
          document.body,
        )}
    </div>
  );
}

function PloySheet({ ploy, kind, onClose, onUse }: { ploy: PloyChoice; kind: string; onClose: () => void; onUse: () => void }) {
  const name = titleCase(ploy.name);
  return (
    <div class="overlay-page ploy-sheet" role="dialog" aria-modal="true" aria-label={`Ploy: ${name}`}>
      <div class="overlay-head">
        <button class="icon-only ghost" aria-label="Back" onClick={onClose}>
          <IconBack size={24} />
        </button>
        <h2>{name}</h2>
      </div>
      <div class="overlay-body">
        <div class="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <span class="tag">{kind}</span>
          {typeof ploy.cp === 'number' && <span class="tag">{ploy.cp}CP</span>}
        </div>
        <p class="rule-text ploy-text">{ploy.text || 'No rule text is recorded for this option.'}</p>
      </div>
      <div class="overlay-foot">
        {ploy.blockedReason && (
          <p class="muted" style={{ margin: 0 }}>
            Not available: {ploy.blockedReason}.
          </p>
        )}
        <div class="actions">
          <button class="primary" disabled={!!ploy.blockedReason} onClick={onUse}>
            Use {name}
            {costLabel(ploy.cp)}
          </button>
          <button onClick={onClose}>Back</button>
        </div>
      </div>
    </div>
  );
}
