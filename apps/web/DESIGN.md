# Nemesis on club night

The running order comes first. A player needs to know who to meet and where, then whether their result counted. An organiser needs to see outstanding calls and decisions. Standings, seeding estimates and projections have different meanings. Label them beside the numbers.

## Visual language

- Use the paper and dark field palettes in `src/styles/tokens.css`. Use an action fill for the decision at hand, quieter surfaces for filters and a label alongside any status colour.
- Use Oswald for club and event titles, Inter for instructions and controls, and tabular JetBrains Mono for scores and movement. Give aliases room to wrap. Keep a player's name easier to find than their rating.
- Group related controls with spacing, alignment and headings. Use straight rules in tables, compact corners on controls and larger radii only on containing surfaces. Reserve full rounding for avatars and switches.
- Keep match calls, corrections, review and interruptions legible in both themes. A draft needs its own label beside the original match caption. Only a confirmed result belongs in history.
- Provide direct keyboard access, a visible focus outline and at least 44px for phone targets. Keep motion brief and local to the control. Honour reduced motion and avoid animating a live reorder.

## Screens

Use the primitives in `src/components/ui` and their examples in `/ui`. Player search filters while typing, commits a name on selection and preserves the earlier choice on Escape. A player selection sets a view. The reporting credential controls writes separately.

On the ladder, keep the call in one position across playing, waiting and reviewed sets. Preserve round browsing, the highlighted entrant, projected groups and the order through the last settled round. Pinning a row should keep the next navigation target still. On the organiser desk, show live play before queue configuration. Use the same qualification view on the draw tab.

OBS views keep their own type scale, colour and camera geometry. Use the app theme for an embedded board. Review a real event and the full route in addition to the component gallery.

## December

Smashmas is a removable layer. Its lights, rankings landscape and intermission details sit outside score controls and standings. Keep the everyday term available wherever the seasonal copy appears. Turning the decorations off or leaving December keeps the same layout and controls.
