import { type FormatProjection } from './projectionView';
import { ProjectionDoubleElimination } from './ProjectionDoubleElimination';
import { projectionMatchName, projectionPairing } from './projectionBracketLayout';

export function ProjectionBrackets({ projection }: { projection: FormatProjection }) {
  return (
    <div className="projection-layout">
      <h4>Tournament structure and advancement</h4>
      <p className="muted">
        {projection.pools.length > 0
          ? 'Seeds, pool places and winner/loser feeds show the shape of the night. Future results remain unknown.'
          : 'Follow seeded entrants through each bracket. Feeder references show where a pairing comes from; future results remain unknown.'}
      </p>
      <div className="projection-pools">
        {projection.pools.map((pool) => (
          <article key={pool.id} className="projection-pool">
            <h5>
              {pool.label} · {pool.id}
            </h5>
            <ul>
              {pool.entrants.map((entrant) => (
                <li key={entrant}>{entrant}</li>
              ))}
            </ul>
            <p>
              {pool.setCount ?? (pool.entrants.length * (pool.entrants.length - 1)) / 2} sets ·
              {pool.qualifier
                ? `${pool.qualifier.rounds} rounds · future opponents depend on results`
                : 'everyone plays everyone'}
            </p>
            {pool.championship ? (
              <p>
                Top {pool.championship} → championship
                <br />
                Remaining {pool.consolation} → consolation
              </p>
            ) : (
              <p>
                {projection.structure === 'pipeline'
                  ? 'Qualification standings feed the configured brackets'
                  : 'Confirmed pool order → final standings'}
              </p>
            )}
          </article>
        ))}
      </div>
      {projection.brackets.map((bracket) => {
        const matches = projection.matches.filter((m) => m.section === bracket.id);
        if (bracket.kind === 'double_elimination')
          return (
            <ProjectionDoubleElimination key={bracket.id} bracket={bracket} matches={matches} />
          );
        const byId = new Map(matches.map((match) => [match.id, match]));
        const rounds = Math.max(1, ...matches.map((m) => m.round));
        const firstRoundSize = matches.filter((m) => m.round === 1).length;
        const height = Math.max(
          90,
          firstRoundSize * 90,
          ...matches.map((m) => (m.slot + 1) * 2 ** (m.round - 1) * 90),
        );
        const pos = (round: number, slot: number) => ({
          x: (round - 1) * 250 + 10,
          y: (slot * 2 ** (round - 1) + (2 ** (round - 1) - 1) / 2) * 90 + 8,
        });
        return (
          <article key={bracket.id} className="projection-bracket">
            <h4>
              {bracket.label} · {bracket.entrants} entrants
            </h4>
            {bracket.entrants < 2 && (
              <p className="muted">
                {bracket.entrants
                  ? 'One qualifier advances without a played set.'
                  : 'No qualifiers in this bracket.'}
              </p>
            )}
            {matches.length > 0 && (
              <div
                className="projection-scroll"
                role="region"
                aria-label={`${bracket.label} bracket`}
                tabIndex={0}
              >
                <svg
                  role="img"
                  aria-label={`${bracket.label}: ${bracket.entrants} qualifiers, ${rounds} rounds; byes require no station time`}
                  width={rounds * 250}
                  height={height}
                >
                  {matches.flatMap((m) =>
                    m.dependsOn.map((id) => {
                      const parent = byId.get(id)!;
                      const a = pos(parent.round, parent.slot),
                        b = pos(m.round, m.slot);
                      return (
                        <path
                          key={`${id}-${m.id}`}
                          d={`M${a.x + 220},${a.y + 32} H${a.x + 235} V${b.y + 32} H${b.x}`}
                          className="projection-connector"
                        />
                      );
                    }),
                  )}
                  {matches.map((m) => {
                    const { x, y } = pos(m.round, m.slot);
                    const name = projectionMatchName(m);
                    const sides = projectionPairing(m, byId);
                    return (
                      <g key={m.id} className={`projection-node projection-${m.stage}`}>
                        <title>
                          {name}: {sides.join(' vs ')}
                          {m.bye ? ' — automatic bye' : ''}
                        </title>
                        <rect x={x} y={y} width={220} height={64} />
                        <text x={x + 8} y={y + 17} className="projection-node-title">
                          {name}
                          {m.bye ? ' · Bye' : m.conditional ? ' · If needed' : ''}
                        </text>
                        <text x={x + 8} y={y + 37}>
                          {sides[0]}
                        </text>
                        <text x={x + 8} y={y + 55}>
                          {sides[1]}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
