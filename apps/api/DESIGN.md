# YurrNYC visual language

Use NYC transit signage as a reference for the map explorer. The branching Y and the circular layer controls belong to YurrNYC. The letters identify investigation topics, not subway services.

## Hierarchy

The address is the destination. Set it in white beneath a 3px white rule on black. Use the same treatment for the evidence panel title. Keep black section rules in the sidebar and thin gray separators between rows. Let street geometry fill the remaining space. On phones, stack the map above the address and evidence controls.

Use locally bundled Archivo with tabular numbers. Set the wordmark and address at weight 800, section names and totals around 780, and controls at 550–700. Use sentence case for headings. Reserve small uppercase labels for sources and columns.

## Color and interaction

Use ink `#111`, white, muted text `#545454` and yellow `#ffcf16` for the route mark, search arrow and selected building pin. Put the radius directly on the dashed map boundary. Keep streets white and building footprints neutral so the evidence stays visible.

| Layer | Letter | Color |
| --- | --- | --- |
| Noise | N | `#8635ad` |
| Illegal parking | P | `#0057b8` |
| Sanitation | S | `#007847` |
| Street and sidewalk | T | `#d52822` |
| Rodent inspections | R | `#965122` |

Use the same layer color for markers, monthly charts and evidence headings. A filled letter toggles to an outline when hidden; keep the layer name and count available. Give keyboard focus a visible outline. Preserve the full text label next to every letter.
