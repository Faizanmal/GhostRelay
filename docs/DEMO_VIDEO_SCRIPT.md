# GhostRelay Demo Video Script (2:50 Target)

**Purpose:** Show judges how GhostRelay enables operational intelligence and collaboration during internet outages  
**Length:** 2:50 (under 3 minutes)  
**Format:** Screen recording with voiceover (or on-camera narration)  
**Audio:** Script talking points + royalty-free background music (optional)  
**Video Quality:** 1080p 30fps minimum  

---

## Pre-Recording Checklist

- [ ] Dev environment running: `docker-compose up` (all 5 services healthy)
- [ ] Command Center accessible: http://localhost:3000
- [ ] Python hub API running: http://localhost:8000/docs
- [ ] No secrets or personal data visible on screen
- [ ] Screen scaling: 150% or higher for readability in video
- [ ] Microphone working (if doing voiceover)
- [ ] Background noise minimized
- [ ] Recording software ready (OBS Studio, ScreenFlow, or Screencastify)

---

## Segment 1: Problem Statement (20 seconds)

**Narration:**
> "Internet outages, cloud failures, and infrastructure disruptions halt operations. Teams lose visibility, coordination stops, and recovery takes hours. We built GhostRelay: an Autonomous Resilience OS that keeps your operations running, even offline."

**On-Screen:**
1. **Title slide:** "GhostRelay: Autonomous Resilience OS" (3 sec)
2. **Show problem scenario:** Screenshot or animation of a disconnected network graph (5 sec)
3. **Cut to desktop:** Zoom into the Command Center UI (12 sec)

**Talking Points:**
- Traditional ops tools require cloud connectivity
- Offline = blind, paralyzed
- GhostRelay works offline, by default

---

## Segment 2: Offline Operations (40 seconds)

**Narration:**
> "Watch a team member edit operational tasks offline, change device states, and propose automated actions. All changes are cryptographically signed and stored locally. When connectivity returns, every edit is verified and merged—no data loss, no conflicts."

**On-Screen:**
1. **Command Center demo flow:**
   - Open "FieldOps" tab (5 sec)
   - Create a new incident report: "Network down, DC power loss" (10 sec)
   - Add a task: "Check redundant power supplies" (8 sec)
   - Toggle a device status: "Generator" → "Standby" (5 sec)
2. **Show the event log in TrustVault** (5 sec)
   - Screenshot or navigate to: Audit log showing signed entries
3. **Zoom into one entry:** Show Ed25519 signature (2 sec)

**Talking Points:**
- Zero network required
- Changes persist locally
- Each change is signed by the device
- Signatures enable verification later

---

## Segment 3: Offline Verification (30 seconds)

**Narration:**
> "On reconnection, the system verifies every signature against the device's public key. If the network was partitioned, both sides reconciled their changes using CRDTs—deterministic merging that guarantees eventual consistency."

**On-Screen:**
1. **Simulate reconnection:**
   - Open "Sync" or "RelayNet" dashboard (5 sec)
   - Show "Offline" → "Connected" status change (3 sec)
2. **Watch the merge happen (or show a replay):** (10 sec)
   - Log entries appear in a timeline
   - Signatures marked as "Verified"
   - Conflicts resolved (if any) with deterministic rule
3. **Result view:** All devices now have identical event history (5 sec)
   - Screenshot: `Verified: 42 events, 0 conflicts`

**Talking Points:**
- Signatures prevent tampering
- CRDTs guarantee consistency without consensus
- No data loss, even after weeks offline
- Audit trail is immutable

---

## Segment 4: Investigation & Diagnosis (30 seconds)

**Narration:**
> "During recovery, teams can replay history to understand what went wrong. TimeMachine shows the system state at any point in the outage. Run simulations to test fixes before deploying."

**On-Screen:**
1. **Open TimeMachine module** (or show it in the UI) (5 sec)
2. **Pick a time:** "2026-12-01 14:00 UTC — when the outage began" (8 sec)
3. **Show the system state at that time:** (8 sec)
   - Network connectivity map
   - Device health metrics
   - Event log filtered to that time
4. **Simulate a 'what if' scenario:** (5 sec)
   - Screenshot: "If we had failover to backup link, would this have been prevented?"
   - Show the alternate outcome

**Talking Points:**
- History is immutable and replayed deterministically
- Understand root cause
- Test recovery strategies safely
- No guessing in post-mortems

---

## Segment 5: Approval & Automation (30 seconds)

**Narration:**
> "GhostMind suggests automated actions—restoring services, updating configurations, isolating faults. Human operators approve each consequential action. AI is advisory; humans decide."

**On-Screen:**
1. **GhostMind dashboard** (or show in Command Center) (8 sec)
   - Display a proposed action: "Failover to backup database connection"
   - Show the reasoning: "High error rate on primary, backup latency < 50ms"
2. **Approval flow:** (10 sec)
   - Click "Review"
   - Show the action details
   - Click "Approve"
   - Signed approval enters the event log
3. **Result:** Service resumes (5 sec)
   - Graph shows error rate dropping
   - Incident marked as "Resolved"
4. **Audit entry:** Show the approval in the immutable log (7 sec)

**Talking Points:**
- AI speeds up triage, humans approve
- All decisions are audited
- No silent failures
- Approval gate prevents accidents

---

## Segment 6: Closing (10 seconds)

**Narration:**
> "GhostRelay brings Kubernetes-grade reliability to field operations, emergency response, and remote teams. It's offline-first, cryptographically verified, and built on open-source standards. Try it today: github.com/ghostrelay."

**On-Screen:**
1. **Final screen:** Logo + repo link (5 sec)
   - "GhostRelay: Autonomous Resilience OS"
   - "Open source • Offline-first • Cryptographically verified"
   - "github.com/ghostrelay"
2. **Fade to black** (5 sec)

**Talking Points:**
- Closing call to action
- Mention open source
- Emphasize key differentiators: offline-first, verification, automation

---

## Recording Tips

### Audio
- **Voiceover:** Record audio separately, then sync in editing
  - Speak clearly, 1.5 sec per sentence
  - Pause 1 sec between segments
  - Use a USB microphone for better quality
- **Background Music:** Use royalty-free tracks from:
  - Incompetech.com (free, by Kevin MacLeod)
  - Freepik.com (free music library)
  - Epidemic Sound (subscription, judge-friendly)
  - **Important:** No copyrighted music (no movie soundtracks, no brand jingles)

### Screen Recording
- **Tool:** OBS Studio (free, Windows/Mac/Linux)
- **Settings:**
  - 1080p 30fps
  - 10,000 kbps bitrate (quality)
  - Audio: Voiceover track
- **Screen:** 150% scale for text readability
- **Cursor:** Highlight cursor on click (helps judges see interactions)

### Editing (Optional)
- **Free tools:** DaVinci Resolve, Shotcut, OpenShot
- **Paid:** Adobe Premiere Pro, Final Cut Pro
- **Online:** Canva, Kapwing (browser-based, easy)

### Checklist Before Export
- [ ] Total length 2:50 or under
- [ ] No copyrighted audio
- [ ] No personal data, API keys, or secrets visible
- [ ] No watermarks except your project name (optional)
- [ ] Audio is clear and synced
- [ ] Video quality is 1080p 30fps (minimum)

---

## Upload to YouTube

1. **Create unlisted video** (not public, but accessible via link)
2. **Title:** "GhostRelay – Autonomous Resilience OS (Kiroween 2026)"
3. **Description:**
   ```
   GhostRelay: Operational intelligence and collaboration during outages.
   
   Repo: https://github.com/ghostrelay
   Docs: https://github.com/ghostrelay/docs
   Kiroween 2026: https://kiroween.devpost.com/
   ```
4. **Tags:** ghostrelay, offline-first, resilience, ops, kiroween
5. **Thumbnail:** Use the GhostRelay logo or a screenshot from segment 2–3
6. **Copy the link** and paste it in the Devpost form

---

## Fallback Plan (If Recording Fails)

If you can't record a video for any reason:

**Option 1: Screenshot + Voiceover Slideshow**
- Use Canva or PowerPoint to create 10–12 slides from the demo
- Record voiceover narration
- Export as video (Canva can do this directly)
- Time: 30 minutes

**Option 2: GIF Walkthrough**
- Record each segment as a short GIF (5–10 sec)
- Combine in a video editor
- Add voiceover
- Time: 1 hour

**Option 3: Text + Screenshots**
- If video is impossible, create a detailed walkthrough PDF with:
  - 8–10 annotated screenshots
  - Narration text under each
  - Disclaimer: "Video submission pending"
- Judges may lower the presentation score, but they can still evaluate the product

---

## Post-Recording Checklist

- [ ] Video uploaded to YouTube (unlisted is OK)
- [ ] Link works (test in incognito window)
- [ ] Video plays end-to-end without errors
- [ ] Audio is clear (no background noise, good volume)
- [ ] All 6 segments are visible and flow logically
- [ ] No secrets, personal data, or copyrighted material
- [ ] Length is 2:50 or under
- [ ] Copy the YouTube link for Devpost submission

---

## Demo Data

If you need to populate the Command Center with realistic data:

```bash
# From the workspace root:
# 1. Start Docker Compose
docker-compose -f infra/docker-compose.yml up

# 2. Seed sample incidents (optional)
pnpm workspace @ghostrelay/hub run seed

# 3. Create a test user and workspace
# (UI walks through this, or use the API)
curl -X POST http://localhost:8000/v1/workspaces \
  -H "Content-Type: application/json" \
  -d '{"name": "Demo Workspace", "description": "Kiroween demo"}'

# 4. Open Command Center
open http://localhost:3000
```

---

## Timing Reference

Use this to pace your recording:

| Segment | Time | Cumulative |
|---------|------|-----------|
| 1. Problem | 0:20 | 0:20 |
| 2. Offline Ops | 0:40 | 1:00 |
| 3. Verification | 0:30 | 1:30 |
| 4. Investigation | 0:30 | 2:00 |
| 5. Approval | 0:30 | 2:30 |
| 6. Closing | 0:20 | 2:50 |

---

## Questions About the Demo?

**Q: Can I show multiple windows?**  
A: Yes! Judges appreciate multi-window flows. Show Command Center + terminal side-by-side.

**Q: Can I include the installation process?**  
A: Optional. Installation (10 min) + demo (2:50) = 12:50 total. Best to do 2:50 demo only and link installation docs.

**Q: What if I make a mistake during recording?**  
A: Stop and re-record that segment. It's easier to edit a perfect 2:50 than to fix a botched live demo.

**Q: Can I use the same video for multiple hackathons?**  
A: Yes! This video works for Kiroween and similar competitions.

**Q: Do I need an on-camera presenter?**  
A: No. Voiceover + screen recording is perfectly fine.

---

**Ready to record?** Set up the dev environment with `docker-compose up` and start with Segment 1.
