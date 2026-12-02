# GhostRelay Demo Video Script
**Duration:** Under 3 minutes (target 2:30)  
**Format:** Screen recording + voiceover  
**Audience:** Hackathon judges  
**Goal:** Show the product working end-to-end in a realistic scenario

---

## Setup (Before Recording)

### Browser Windows (Pre-open)
1. **Window 1:** `http://127.0.0.1:3000` (FieldOps app) – logged in as "field.operator@example.com"
2. **Window 2:** `http://127.0.0.1:3000` (supervisor dashboard) – logged in as "supervisor@example.com"
3. **Terminal:** Already ran `pnpm bootstrap`, `pnpm infra:up`, migrations done

### Demo Data Seeded
- Workspace: "Beta Org"
- Assets: "Generator Room", "Water Pump", "Roof" with QR labels
- Work orders: 2 pending (high priority)
- Sample PDF uploaded to Knowledge Hub

### Developer Tools
- DevTools open on mobile viewport (390px) in Window 1 to show responsive UI
- Network offline capability ready (for Part 4)

---

## Video Script

### Part 1: The Problem (20 seconds)

**VISUAL:** Show a split screen: 
- Left: Office with no power (lights off, computer down)
- Right: Dashboard showing "API Unreachable"

**VOICEOVER:**
> "It's 2:47 PM. The internet's down. Your cloud services are offline. But field teams still need to work. Equipment still needs maintenance. Decisions still need approval."
> 
> "This is **GhostRelay**—a platform where your teams operate, collaborate, and make decisions **even when the internet fails**."

---

### Part 2: Offline Fieldwork (45 seconds)

**VISUAL:** Window 1 (FieldOps app, responsive mobile view)

**ACTION SEQUENCE:**
1. **[0:30]** Show FieldOps home screen – asset list, work orders
   - Voiceover: "Let's say Sarah is in the field, checking the generator room for maintenance."
2. **[0:35]** Tap "Generator Room" work order
   - Open detail: tasks, checklist items
3. **[0:40]** Mark DevTools to "Offline" (Network tab → Offline)
   - App stays responsive, no errors
   - Show notification badge: "1 unsynced change" (red)
4. **[0:45]** Create a new inspection task: "Oil Level Check"
   - Fill out: "Oil level normal, temp 68°C"
   - Tap "Complete"
5. **[0:50]** Show badge still shows "Unsynced"
   - Voiceover: "The work is saved locally. When Sarah reconnects, it syncs automatically."

**VOICEOVER:**
> "Sarah doesn't have connectivity at the job site. But **GhostRelay works offline**. She records an inspection, marks a task complete, and everything saves locally. No data is lost."

---

### Part 3: Verification & Sync (40 seconds)

**VISUAL:** Window 2 (supervisor dashboard)

**ACTION SEQUENCE:**
1. **[0:55]** Show Window 1: Turn connectivity back on (DevTools → Online)
   - App automatically syncs
   - Badge clears (green "Synced")
2. **[1:00]** Refresh Window 2 (supervisor dashboard) → Approvals screen
   - New approval appears: "Approval required for Oil Level Check"
3. **[1:05]** Show approval detail:
   - 2-of-2 required (supervisor + operations lead)
   - Sarah's digital signature (device fingerprint shown)
4. **[1:10]** Supervisor clicks "Approve"
   - Shows cryptographic signature (blurred in video but visible)
   - Backend verifies signature
5. **[1:15]** Go back to Window 1 → Work order is updated
   - Inspection marked "Approved"
   - Asset status changes from "Pending" to "Compliant"

**VOICEOVER:**
> "When Sarah reconnects, her work syncs to the central authority. Each approval is **cryptographically signed**—verified by the system to prevent tampering. The network can't trick GhostRelay into accepting forged decisions."
> 
> "And every step is **audited forever**. We can replay the entire sequence to understand what happened, when, and who approved it."

---

### Part 4: Investigation (35 seconds)

**VISUAL:** TimeMachine / Investigation screen

**ACTION SEQUENCE:**
1. **[1:50]** Show timeline of events (last 5 minutes)
   - Oil Level Check created
   - Sarah's sync event
   - Supervisor's approval
2. **[1:55]** Hover over event markers – show event details
   - Timestamp, device signature, payload hash
3. **[2:00]** Click "Reconstruct at this point"
   - System shows: "What was the system state at 1:10 PM?"
   - Asset status at that moment shown
4. **[2:05]** (Optional) If GhostMind is running: Click "Analyze"
   - AI suggests: "Oil level critical. Recommend maintenance tomorrow morning."
   - Shows confidence (0–100%) and explanation

**VOICEOVER:**
> "The entire history is stored as a **cryptographically signed ledger**. If you need to investigate an incident, you can rewind to any moment and ask: 'What happened? Who made this decision? Was it authorized?'"
> 
> "AI-assisted analysis can help you spot patterns. But **humans always approve critical actions**."

---

### Part 5: The Why (20 seconds)

**VISUAL:** Show dashboard with 3 panels:
- Nodes status (all green)
- Last sync times (all recent)
- Offline indicator (gray / no connectivity badge)

**VOICEOVER:**
> "GhostRelay is built on **13 open-source modules**. Every component is tested, cryptographically verified, and designed for **offline-first operation**."
> 
> "It runs anywhere: laptops, phones, local servers. It syncs over LAN, encrypted bundles, or the internet—your choice."

---

### Part 6: Call to Action (10 seconds)

**VISUAL:** Show repository URL and demo instructions

**VOICEOVER:**
> "Try it yourself. **10-minute setup. No cloud required.**"
>
> "[Show URL on screen]"
> 
> "Open source. MIT license. Built for Kiroween 2026."

---

## Video Production Checklist

- [ ] Record at 1920x1080, 30 fps
- [ ] Clear voiceover (no background noise, 0.5s silence at start/end)
- [ ] Text overlays for key terms (Offline, Cryptographic, Signed, Verified)
- [ ] Smooth transitions between screens (1-2s fade)
- [ ] Background music (subtle, non-copyrighted, e.g., Incompetech)
- [ ] Upload to YouTube (public, include links in description)
- [ ] Duration: 2:30–2:50 (practice pacing)

---

## Talking Points (If Asked During Demo)

**Q: "How is this different from Figma/Notion/Linear?"**
> Those are designed for internet-first. GhostRelay is built for offline-first. Everything works without connectivity. When you reconnect, changes merge automatically without conflicts.

**Q: "What about data privacy?"**
> All data is encrypted locally. The hub never sees plaintext. Sensitive fields are signed by the device that created them. Even the cloud can't forge a decision—the cryptography prevents it.

**Q: "Can I run this in production?"**
> Phase 1 is local-first with optional hub. Phase 2 (Q1 2027) adds multi-node Kubernetes. See `docs/roadmap.md` for the full timeline.

**Q: "What about performance at scale?"**
> Tested with 1000-event ledgers, 5+ concurrent devices, 500+ async workflows. Benchmarks are in `docs/test-reports/`. See `docs/blockers.md` for hardware recommendations.

---

## Fallback Plan (If Live Demo Fails)

If the demo crashes or doesn't load:
1. **Stop and admit it.** "Let me restart the services. This takes 30 seconds."
2. **Show the code** (`packages/fieldops/src/app.tsx` on screen) while restarting
3. **Explain the architecture** while waiting
4. **Restart.** Services usually come up in 20–30 seconds
5. **If it still fails:** Play a pre-recorded screen capture (30 seconds) showing the same workflow

**Have the pre-recorded video saved locally:**
- Filename: `ghostrelay-demo-backup.mp4`
- Quality: 1920x1080, 30 fps
- Duration: 1:30 (compressed demo, same workflow)
- Keep on USB or in cloud (GitHub releases, Drive, etc.)

---

## Post-Demo Q&A Topics

**Expected Questions:**

1. **Security** – "How do you prevent a rogue device from forging approvals?"
   - Answer: AuthCausal + RLS. See `docs/adr/0007-no-cookies.md`

2. **Conflict Resolution** – "What if two people edit the same field offline?"
   - Answer: CRDT merge (Automerge) or operational transforms. Conflicts shown to user. See `docs/architecture/11-conflict-resolution.md`

3. **Testing** – "What if you lose network mid-write?"
   - Answer: Transactions are atomic locally. Syncs use idempotency keys. See RelayNet tests in `docs/test-reports/`

4. **Business Case** – "Who would actually use this?"
   - Answer: Field operations during outages, remote teams in unstable connectivity zones, compliance-heavy orgs (audit trail required), mission-critical ops (no downtime)

---

## Timing Checklist

| Segment | Time | Cumulative |
|---------|------|-----------|
| Problem | 0:20 | 0:20 |
| Offline fieldwork | 0:45 | 1:05 |
| Verification & sync | 0:40 | 1:45 |
| Investigation | 0:35 | 2:20 |
| Why GhostRelay | 0:20 | 2:40 |
| CTA | 0:10 | 2:50 |
| **Total** | | **2:50** ✓ |

---

## Recording Setup

```bash
# Terminal: Keep this running during recording
pnpm --filter @ghostrelay/web start  # Terminal 1
pnpm --filter @ghostrelay/api start  # Terminal 2 (or separate terminal)

# DevTools (Chrome)
F12 → Network tab → Offline button (ready to click)
Mobile view: Cmd+Shift+M (or F12 → Responsive Design)
Set viewport to 390x844 (iPhone 12 Pro)

# Recording software
- OBS Studio (free, recommended)
- ScreenFlow (macOS)
- Camtasia (commercial)

Settings:
- 1920x1080, 30 fps
- Bitrate: 5000 kbps (H.264)
- Mic: USB condenser (quiet room)
```

---

## Script Phrases to Avoid

❌ "It's the best..."  
❌ "Revolutionary..."  
❌ "No one else has..."  
✅ "Here's how it handles..."  
✅ "Unlike cloud-first tools, GhostRelay..."  

❌ "Unlimited scale"  
✅ "Tested to 1000 events, 5+ devices" (cite evidence)

❌ "Zero downtime"  
✅ "Works offline; syncs when connectivity returns" (accurate)

---

## Checklist Before Submission

- [ ] Video uploaded to YouTube (public, unlisted OK)
- [ ] Video duration: 2:30–3:00
- [ ] No copyrighted music (use Incompetech or Creative Commons)
- [ ] No personal data shown (blur or fake emails)
- [ ] Clear audio (voiceover tested on speakers)
- [ ] Link in Devpost submission description
- [ ] Link in README.md under "Demo"
- [ ] Backup copy saved locally

