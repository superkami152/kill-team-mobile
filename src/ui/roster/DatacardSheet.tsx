/**
 * The full datacard for one catalogue entry, over the roster builder: stats, keywords, every
 * weapon with its profiles (marked carried / option), the weapon choices this entry offers,
 * abilities and unique actions. Choosing nine operatives from names and a stat line is
 * choosing blind; this is the card you would hold at the table.
 */
import { alwaysAvailableWeapons } from '../../teams/selection.ts';
import { IconBack, IconPlus } from '../icons.tsx';
import { baseLabel, profileLine } from './OperativeCard.tsx';
import { choiceGroups, offeredWeapons, type EntryRow, type TeamData } from './rules.ts';

const titleCase = (s: string): string => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function DatacardSheet({
  data,
  row,
  onClose,
  onAdd,
  addBlockedReason,
}: {
  data: TeamData;
  row: EntryRow;
  onClose: () => void;
  /** Present when the entry can be added from here. */
  onAdd?: (() => void) | undefined;
  /** Why it cannot be added right now, shown instead of the button. */
  addBlockedReason?: string | undefined;
}) {
  const { entry, card } = row;
  const groups = choiceGroups(entry);
  const offered = offeredWeapons(entry);
  const always = new Set(
    [...entry.alwaysWeapons, ...(card ? alwaysAvailableWeapons(data, card) : [])].map((w) => w.toLowerCase()).filter((w) => !offered.has(w)),
  );
  const optionWeapons = new Set(groups.flatMap((g) => g.choices.flatMap((c) => c.weapons.map((w) => w.toLowerCase()))));
  for (const w of offered) optionWeapons.add(w);

  return (
    <div class="overlay-page datacard-sheet" role="dialog" aria-modal="true" aria-label={`Datacard: ${card?.name ?? entry.role}`}>
      <div class="overlay-head">
        <button class="icon-only ghost" aria-label="Back" onClick={onClose}>
          <IconBack size={24} />
        </button>
        <h2>{titleCase(card?.name ?? entry.role)}</h2>
      </div>
      <div class="overlay-body">
        {card ? (
          <>
            <div class="row op-stats" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span class="tag">APL {card.apl}</span>
              <span class="tag">MOVE {card.move}"</span>
              <span class="tag">SAVE {card.save}+</span>
              <span class="tag">WOUNDS {card.wounds}</span>
              <span class="tag">{baseLabel(card)}</span>
              {entry.isLeader && <span class="tag is-ok">LEADER</span>}
            </div>
            <p class="dim datacard-keywords">{card.keywords.join(', ')}</p>

            {groups.length > 0 && (
              <section class="card">
                <h2>Weapon choices</h2>
                <p class="muted" style={{ marginTop: 0 }}>
                  Chosen after you add this operative, under “Your kill team”.
                </p>
                {groups.map((g) => (
                  <div key={g.id} style={{ marginBottom: 8 }}>
                    <div class="muted">{g.label}</div>
                    <ul class="datacard-list">
                      {g.choices.map((c) => (
                        <li key={c.id}>{c.label}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )}

            <section class="card">
              <h2>Weapons</h2>
              <ul class="op-weapons">
                {card.weapons.map((w) => {
                  const key = w.name.toLowerCase();
                  return (
                    <li key={w.name}>
                      <span>{w.name}</span>
                      {always.has(key) && <span class="tag">always carried</span>}
                      {!always.has(key) && optionWeapons.has(key) && <span class="tag is-warn">option</span>}
                      {w.profiles.map((p, i) => (
                        <div key={`${w.name}-${p.name ?? i}`} class="muted">
                          {p.name ? `${p.name}: ` : ''}
                          {profileLine(p)}
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </section>

            {card.abilities.length > 0 && (
              <section class="card">
                <h2>Abilities</h2>
                {card.abilities.map((a) => (
                  <div key={a.id} class="datacard-rule">
                    <strong>{titleCase(a.name)}</strong>
                    <p class="rule-text">{a.text}</p>
                  </div>
                ))}
              </section>
            )}

            {card.uniqueActions.length > 0 && (
              <section class="card">
                <h2>Unique actions</h2>
                {card.uniqueActions.map((u) => (
                  <div key={u.id} class="datacard-rule">
                    <strong>
                      {titleCase(u.name)} · {u.ap}AP
                    </strong>
                    <p class="rule-text">{u.text}</p>
                  </div>
                ))}
              </section>
            )}
            {data.sourceUrl && (
              <p class="dim">
                Source:{' '}
                <a href={data.sourceUrl} target="_blank" rel="noreferrer">
                  {data.name} rules
                </a>
              </p>
            )}
          </>
        ) : (
          <p class="muted">No datacard found for {entry.role}.</p>
        )}
      </div>
      <div class="overlay-foot">
        <div class="actions">
          {onAdd ? (
            <button class="primary" onClick={onAdd}>
              <IconPlus size={20} /> Add {titleCase(entry.role)}
            </button>
          ) : (
            addBlockedReason && <p class="muted" style={{ margin: 0 }}>{addBlockedReason}</p>
          )}
        </div>
      </div>
    </div>
  );
}
