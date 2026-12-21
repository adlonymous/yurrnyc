# Architecture decision records

| ID | Status | Decision |
| --- | --- | --- |
| [0001](0001-shared-data-plane.md) | Accepted | Use one versioned data plane for every investigation. |
| [0002](0002-city-packs.md) | Accepted | Isolate local rules in city packs and source access in reusable connectors. |
| [0003](0003-cloudflare-effect-alchemy.md) | Accepted | Run on Cloudflare with Effect and Alchemy. |

Accepted records document project direction. Implementation and deployment status are tracked separately in the [roadmap](../roadmap.md).

## Pending evidence

- Which spatial index and exact geometry engine meet accuracy, latency, and cost requirements?
- Which data belongs in R2, D1, or Basin? How will indexes and map tiles reference a snapshot?
- Which resources can Alchemy provision and remove safely in isolated previews?
- What retention and replay policies are feasible for public, personal, and commercial data?

Add a numbered Markdown record for each consequential choice. Include status, context, decision, consequences, and supporting evidence. When a decision changes, link the replacement and mark the earlier record superseded.
