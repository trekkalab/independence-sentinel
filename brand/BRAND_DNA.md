# The Independence Sentinel — Visual Brand DNA & Editorial Rules

This document preserves the visual identity established in the original Next.js prototype (`src/app/globals.css`, `src/components/public/Masthead.tsx`) and adapts it for the **December 14, 2026 newsletter-first reboot**.

---

## 1. Visual Identity

### Palette (Newsprint, Ink & Antique Brass)
| Role | Hex | Token | Usage |
|---|---|---|---|
| **Desk Canvas** | `#e9dfcd` | `--sentinel-paper-canvas` | Outer page background behind sheets |
| **Print Sheet** | `#f4ecdd` | `--sentinel-paper-sheet` | Masthead, footer, cream QR bar cards |
| **Edition Bar** | `#f7f1e6` | `--sentinel-paper-warm` | Top edition strip, subtle callouts |
| **Reading Sheet** | `#faf6ee` | `--sentinel-paper-email` | Primary email canvas & article sheet |
| **Sponsor Fill** | `#f2e8d5` | `--sentinel-paper-sponsor` | Visually distinct container for **Sponsor** slots |
| **Ink Black** | `#181512` | `--sentinel-ink-black` | Masthead title, double rules, primary headlines |
| **Body Ink** | `#2a241d` | `--sentinel-ink-body` | Event descriptions & editor's letter |
| **Muted Metadata** | `#6d6253` | `--sentinel-ink-subtle` | Times, venues, ownership disclosures, colophon |
| **Antique Brass** | `#8b6b2e` | `--sentinel-brass` | Section labels (`FRIDAY`, `SATURDAY`, `SPONSOR`), links |
| **Bar Noir Stock** | `#181512` / `#c8a45d` | `--sentinel-noir-bg` / `--sentinel-brass-bright` | Optional dark-stock bar table cards for dim lighting at The Sentinel Room |

### Typography
- **Masthead & Editorial Copy**: Classic serif stack (`'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Georgia, 'Times New Roman', serif`). Works identically in Apple Mail, Gmail, web pages, and print with zero webfont latency.
- **Edition Bars, Section Kickers, Dates & Disclosures**: System sans-serif (`-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`) set at `12px`, bold, uppercase, with wide letter-spacing (`0.16em`–`0.24em`).
- **Signature Structural Motifs**:
  - **Double-rule masthead divider** (`3px double #181512`) separating the flag (`THE INDEPENDENCE SENTINEL`) and edition line (`Thursday, December 17, 2026 · Weekend edition · No. 1`) from the editor's letter.
  - **Brass kicker + hairline rule** (`FRIDAY ————`) before each weekend block.
  - **Visual firewall for sponsors**: Sponsor blocks always sit in a clearly boxed `#f2e8d5` container with a `#c9b794` border, uppercase `SPONSOR` kicker, and explicit ownership/independence disclosure underneath.

---

## 2. Editorial & Compliance Guardrails

1. **Namesake, not continuous run**: Reference the original weekly as *"named for the weekly that covered Independence starting in 1866."* Never write *"since 1866."*
2. **House Character Disclosure**: **The Sentinel** is a pen name, not a person. Every issue and page must state that real people in Independence check every listing before it goes out.
3. **Sponsor Firewall**:
   - The Sentinel Room (208 W Lexington, on the Square) appears **only** in clearly marked `Sponsor` slots, never as an editorial pick.
   - Nobody pays to be a pick, including the owners.
   - **Stage 5 Student Section rule**: Student-written school sports and performance features require a **separate, non-alcohol sponsor**. Bar/alcohol sponsors are strictly disallowed on student content.
4. **The Voice Test**: Read the **Vaile Mansion** pick (dry humor) and **Wreaths Across America** pick (sincere, restrained) back to back. The Sentinel's voice must carry both naturally—never cynical about serious civic moments, never stiff about local quirks.
5. **List Privacy**: Keep *"We never sell or share the list"* only if enforced across every business the owners operate.
