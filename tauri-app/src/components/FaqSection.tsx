import type { ReactNode } from "react";

interface Faq {
  q: string;
  a: ReactNode;
}

interface FaqGroup {
  title: string;
  items: Faq[];
}

/** Settings → FAQ. Answers the questions people most often get wrong about
 * uploading time to Jira -- above all, what an upload can and can't change.
 * Each answer is written against how the app really behaves (see
 * src-tauri/src/worklog.rs: new blocks are POSTed as new worklogs; an
 * already-uploaded block is only ever PUT after the user ticks it under
 * "Changed since upload" and confirms), so update these if that changes. `teamLabel` is "QDM" or "task" depending
 * on the department. */
export function FaqSection({ teamLabel, isAccreditation }: { teamLabel: string; isAccreditation: boolean }) {
  const groups: FaqGroup[] = [
    {
      title: "Uploading to Jira",
      items: [
        {
          q: "What does Upload to Jira actually do?",
          a: (
            <p>
              For every block you tick, it adds one new <strong>worklog</strong> to the linked {teamLabel} in
              Jira: the block's start time, its length (end minus start), and its Notes as the worklog comment.
              Blocks you changed after uploading them can also be updated, but only when you choose to -- see
              "I changed a block after uploading it" below.
            </p>
          ),
        },
        {
          q: "Will an upload overwrite anything in Jira?",
          a: (
            <>
              <p>
                Not by default. A normal upload only <strong>adds</strong> new worklogs for blocks that haven't
                been uploaded yet. It never touches ones already in Jira, including ones you entered there
                yourself. Uploading Monday twice can't overwrite Monday.
              </p>
              <p>
                The exceptions are blocks you uploaded and then changed or deleted. A changed block is only
                updated if you tick it under <strong>Changed since upload</strong>, and a deleted one is only
                removed from Jira if you tick it under <strong>Deleted since upload</strong>. Either way you're
                shown exactly what will happen and asked to confirm first.
              </p>
            </>
          ),
        },
        {
          q: "How does it stop me logging the same block twice?",
          a: (
            <p>
              Once a block uploads successfully it's marked as uploaded: it gets a ✓ on the Timesheet, and the
              Upload window skips it from then on (its day tile shows "Uploaded"). Only blocks that haven't been
              uploaded yet can be ticked.
            </p>
          ),
        },
        {
          q: "I changed a block after uploading it. Does Jira update?",
          a: (
            <>
              <p>
                Not on its own. Saving a change only updates the Timesheet, and you'll see a notice saying Jira
                hasn't changed yet. The block stays marked as uploaded, so it isn't sent again as a new worklog.
              </p>
              <p>
                To update Jira, open <strong>Upload to Jira</strong>. The block is listed under{" "}
                <strong>Changed since upload</strong> with what it was and what it is now. Tick it and press
                Upload. You'll get a confirmation showing what will be overwritten, and nothing in Jira changes
                until you approve it. Leave it unticked and Jira stays as it is.
              </p>
              <p>
                Blocks uploaded before this feature existed can't be updated from the app (it doesn't know which
                Jira worklog they became), so correct those in Jira directly.
              </p>
            </>
          ),
        },
        {
          q: "What does the overwrite warning mean?",
          a: (
            <>
              <p>
                When you update changed blocks, the app first checks each worklog in Jira. The warning lists
                every block that will be replaced, with the old time and note crossed out next to the new ones.
              </p>
              <ul>
                <li>
                  <strong>Edited in Jira too:</strong> if someone changed that worklog in Jira after your last
                  upload, it's highlighted and defaults to <strong>Keep Jira's version</strong>. Choose "Overwrite
                  with mine" only if your Timesheet is the correct one.
                </li>
                <li>
                  <strong>Deleted in Jira:</strong> there's nothing left to update, so it's skipped.
                </li>
                <li>
                  <strong>Ticket changed:</strong> a worklog can't move to a different {teamLabel}. That block
                  can't be ticked, so fix it in Jira.
                </li>
              </ul>
              <p>Only worklogs this app created are ever updated.</p>
            </>
          ),
        },
        {
          q: "I deleted a block that was already uploaded. What happens in Jira?",
          a: (
            <>
              <p>
                Nothing changes in Jira straight away: the worklog stays there, still counting towards your
                hours, and you're asked to confirm before an uploaded block is deleted. Undo brings the block
                back still marked as uploaded.
              </p>
              <p>
                Next time you open Upload to Jira, the deleted block is listed under{" "}
                <strong>Deleted since upload</strong>, unticked. Tick it to remove its worklog from Jira. You'll
                be asked to confirm, because <strong>removing a worklog can't be undone</strong>. If someone
                edited that worklog in Jira since your upload, it's highlighted and defaults to{" "}
                <strong>Keep it in Jira</strong>. Left unticked, Jira stays as it is.
              </p>
              <p>
                This matters if you redraw a block instead of editing it: the new block uploads as a new worklog,
                so remove the old one too or that time is logged twice. (Editing the original block and ticking
                it under "Changed since upload" avoids this.)
              </p>
              <p>
                Blocks uploaded before version 2.9.0 can't be matched to their Jira worklog, so they can't be
                removed from here. The window says so; delete those in Jira yourself.
              </p>
            </>
          ),
        },
        {
          q: "Can I upload just one day, or plan the whole week ahead?",
          a: (
            <p>
              Yes. The Upload window has a tile for each day: tick the days you want and only those are sent.
              Plan the rest of the week in advance and leave those days unticked until you've worked them.
              "Select whole week" ticks every ready day in one click, and Settings → Jira Cloud Upload lets you
              choose whether the window opens with days up to today ticked or the whole week. That only covers
              new blocks: ones under "Changed since upload" are never ticked for you.
            </p>
          ),
        },
        {
          q: "Is there a limit on how many hours I can upload in a day?",
          a: (
            <>
              <p>
                Jira doesn't stop you, but the app checks for you. For every day you've ticked, the Upload window
                adds up what would be in Jira for that day (blocks already uploaded plus the ones you're adding)
                and compares it with that day's working hours from Settings. If it's more, the day is marked{" "}
                <strong>Over hours</strong> and you get a warning with the total before you upload. You can still
                go ahead, but it asks you to confirm first.
              </p>
              <p>
                The limit is each day's own working hours (Settings → Work Hours), so if your team expects 8
                hours a day, set your working hours to match.
              </p>
            </>
          ),
        },
        {
          q: "What happens if two time blocks overlap?",
          a: (
            <>
              <p>
                The app allows it and shows overlapping blocks side by side in the same day. It doesn't merge them,
                and each block counts in full:
              </p>
              <ul>
                <li>
                  <strong>Totals add up:</strong> the "logged / target" figure under each day and the Summary add
                  every block's length together, so two blocks covering the same hour count as two hours.
                </li>
                <li>
                  <strong>Each uploads separately:</strong> every block becomes its own worklog, and Jira adds
                  them together as well. Overlapping time can leave you with more hours in Jira than you were
                  actually at work.
                </li>
              </ul>
              <p>
                That's what you want if you really did work on two things at once and your team logs it that way.
                Otherwise, shorten, move or delete one of them before uploading. The Upload window warns you
                about overlapping blocks on any day you've ticked, and asks you to confirm before it uploads them. A quick way to end up with an
                overlap by accident is Ctrl/Cmd+click, which duplicates a block in place until you drag the copy
                somewhere else. Overlapping blocks that have already been uploaded stay in Jira until you remove
                them (under "Deleted since upload" if you deleted the block here, otherwise in Jira).
              </p>
            </>
          ),
        },
        {
          q: "Why can't I tick a block?",
          a: (
            <>
              <p>The Upload window shows the reason next to the block:</p>
              <ul>
                <li>
                  <strong>Notes needed</strong>: Notes become the worklog comment, so every block needs one.
                  After you open the Upload window, blocks missing a note are also outlined in red on the Timesheet so they're easy to find.
                </li>
                <li>
                  <strong>The {teamLabel} is closed</strong>: Jira won't take time on a closed ticket. Open the
                  Activity in Activities and move it out of the "Archived" project, which reopens it in Jira.
                </li>
                <li>
                  <strong>Linked ticket changed</strong> (changed blocks only): a worklog can't move between
                  tickets, so edit it in Jira.
                </li>
              </ul>
              <p>
                Blocks that aren't linked to a {teamLabel} (including "No activity" blocks) are never uploaded.
              </p>
            </>
          ),
        },
        {
          q: "What if some blocks fail to upload?",
          a: (
            <p>
              Each block is sent and reported on its own. The ones that worked are marked as uploaded and the
              ones that failed are listed with the reason. Open Upload to Jira again and the failed blocks are
              still there to retry, without repeating the ones that already went.
            </p>
          ),
        },
        {
          q: "What time zone is used?",
          a: (
            <p>
              Your computer's local time zone. A block at 09:00 shows as 09:00 on that day in Jira, including
              across daylight saving changes.
            </p>
          ),
        },
        {
          q: "Does a duplicated block count as uploaded?",
          a: (
            <p>
              No. A duplicate is new work, so it has to be uploaded in its own right. Moving or editing a block
              doesn't change its uploaded status.
            </p>
          ),
        },
        {
          q: "Does the app change anything else in Jira?",
          a: (
            <p>
              Besides worklogs, only two things, both from the Activities screen: archiving an Activity closes its{" "}
              {teamLabel} in Jira, and moving it back out of "Archived" reopens it. If you don't want the ticket
              closed, use <strong>Hide only</strong> instead of Archive: it hides the Activity and leaves the
              ticket alone. Hidden Activities can be brought back from the <strong>Hidden</strong> tab of
              Import from Jira, which doesn't change Jira either. Importing and uploading never change a ticket's status.
            </p>
          ),
        },
      ],
    },
    {
      title: "Importing from Jira",
      items: [
        {
          q: `Why isn't one of my ${teamLabel}s in the Import list?`,
          a: isAccreditation ? (
            <p>
              Import lists the Sub-tasks assigned to you, either under stories in epics named "Accreditation
              Delivery" or anywhere in the TISACC project, with the status Open, In Progress or Pipeline. Closed
              and Archive ones appear under the archived tab. A ticket assigned to someone else, not a Sub-task,
              or in another status (On-Hold, for example) won't show up.
            </p>
          ) : (
            <p>
              Import lists the Sub-tasks assigned to you with the status In Progress or Pipeline; Closed ones
              appear under the archived tab. A ticket assigned to someone else, not a Sub-task, or in another
              status won't show up.
            </p>
          ),
        },
        {
          q: "Does importing change anything in Jira?",
          a: <p>No. Importing only reads from Jira, and nothing is written back.</p>,
        },
        {
          q: "Where is my Jira API token kept?",
          a: (
            <p>
              In your computer's own keychain, not in the app's database. Once saved it's never shown again.
              You can clear it in Settings → Jira Cloud Upload.
            </p>
          ),
        },
      ],
    },
  ];

  return (
    <section className="card">
      <h2>FAQ</h2>
      {groups.map((group) => (
        <div key={group.title} className="faq-group">
          <h3>{group.title}</h3>
          {group.items.map((item) => (
            <details key={item.q} className="faq-item">
              <summary>{item.q}</summary>
              <div className="faq-answer">{item.a}</div>
            </details>
          ))}
        </div>
      ))}
    </section>
  );
}
