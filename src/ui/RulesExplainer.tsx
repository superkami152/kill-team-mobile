/**
 * "Why?": the rules behind a log line or a refusal, full screen over the battle.
 *
 * Each card says where its words come from and whether the app applies the rule for you or
 * only reminds you of it, because learning a rule the app silently skips would teach it wrong.
 */
import type { RuleRef } from '../rules/catalog.ts';
import { IconBack } from './icons.tsx';

const CATEGORY: Record<RuleRef['category'], string> = {
  core: 'Core rule',
  action: 'Action',
  'weapon-rule': 'Weapon rule',
  'faction-rule': 'Faction rule',
  'strategy-ploy': 'Strategy ploy',
  'firefight-ploy': 'Firefight ploy',
  ability: 'Operative ability',
  'unique-action': 'Unique action',
  equipment: 'Equipment',
  'crit-op': 'Crit op',
  'tac-op': 'Tac op',
  'kill-op': 'Kill op',
  initiative: 'Initiative',
};

const ENFORCEMENT: Record<RuleRef['enforcement'], { label: string; cls: string; hint: string }> = {
  engine: { label: 'Applied by the app', cls: 'tag is-ok', hint: 'The game engine resolves this rule automatically.' },
  reminder: {
    label: 'Reminder: apply it yourself',
    cls: 'tag is-warn',
    hint: 'The app shows this rule but does not resolve it automatically. Apply it at the table.',
  },
  summary: { label: 'Plain-language summary', cls: 'tag', hint: 'Written for this app; check the official wording for edge cases.' },
};

export function RulesExplainer({
  heading,
  quote,
  refs,
  onClose,
  onOpen,
}: {
  heading: string;
  /** The log line or refusal being explained. */
  quote?: string;
  refs: RuleRef[];
  onClose: () => void;
  /** Open a related rule by id. */
  onOpen?: (id: string) => void;
}) {
  return (
    <div class="overlay-page rules-explainer" role="dialog" aria-modal="true" aria-label={heading}>
      <div class="overlay-head">
        <button class="icon-only ghost" aria-label="Back" onClick={onClose}>
          <IconBack size={24} />
        </button>
        <h2>{heading}</h2>
      </div>
      <div class="overlay-body">
        {quote && <p class="muted rules-quote">“{quote}”</p>}
        {refs.length === 0 && (
          <div class="card">
            <p class="muted" style={{ margin: 0 }}>
              No specific rule is linked to this line yet. It is usually a step of the game sequence; the battle log
              explains the step itself.
            </p>
          </div>
        )}
        {refs.map((r) => {
          const enf = ENFORCEMENT[r.enforcement];
          return (
            <article key={r.id} class="card rule-card" data-rule={r.id}>
              <h2>{r.title}</h2>
              <div class="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                <span class="tag">{CATEGORY[r.category]}</span>
                <span class={enf.cls} title={enf.hint}>
                  {enf.label}
                </span>
              </div>
              <p class="rule-text">{r.text}</p>
              {r.source && (
                <p class="dim" style={{ margin: '8px 0 0' }}>
                  {r.wording === 'verbatim' ? 'Source: ' : ''}
                  {r.source.url ? (
                    <a href={r.source.url} target="_blank" rel="noreferrer">
                      {r.source.label}
                    </a>
                  ) : (
                    r.source.label
                  )}
                  {r.source.version ? ` · ${r.source.version}` : ''}
                </p>
              )}
              {onOpen && r.related && r.related.length > 0 && (
                <div class="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {r.related.map((id) => (
                    <button key={id} class="quiet" onClick={() => onOpen(id)}>
                      See also: {id.replace(/^[a-z]+\./, '').replace(/-/g, ' ')}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
