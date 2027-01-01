# ADR-0025: Each thing's settings live in one place

- Status: accepted
- Date: 2027-01-01
- Tasks: 1.8yg, 1.8yh
- PRs: #148
- Docs affected: docs/design.md, docs/architecture.md

## Context
Settings were spread around and some had no home. The group name's Edit link sat in the menu. The member list sat under the group page's "New event" form, where nobody looks. The invite link was in two places. Remove member, Leave group, New invite link and Delete group had no place at all. Each new feature raised the same question of where it goes, and the owner wanted to stop moving things around later.

## Decision
Each thing's settings live in one place, and the menu is only for getting around:
- **An event:** the event page (photos, edit name and date, delete event).
- **You:** the "you" menu behind your initials (name, email, change name, sign out; later face matching, hiding from awards, deleting your account).
- **The group:** a Group settings page, `/groups/<id>/settings`, opened by a gear beside the group name in the sidebar and the phone menu. It holds the name with Edit, the members with Remove or Leave, the invite with New link, and Delete group.
- **The menu:** the group name, the gear, New event, the event list, and the Invite friends shortcut.

Opening the app still lands on the newest event with photos. The old group page is kept only as the New event form, including the first-night screen of a new group.

Rules for Remove and Leave (owner's picks, 1 Jan):
- photos stay in the group when someone is removed or leaves;
- the owner can't leave;
- removing someone doesn't change the invite link by itself.

## Alternatives considered
- **A group home page** with the events, members and invite together: it repeated the sidebar's event list, and the page had no clear purpose.
- **A panel or sheet that opens over the page:** the owner disliked something floating over the page.
- **The settings inside the sidebar**, either swapping its contents or unfolding under the name: too narrow for a member list with Remove links.
- **"4 members" in the menu as a link:** a count that looks like a label, and a second way to the same place.

## Consequences
- A new setting has an obvious home, and the menu stays simple.
- The gear is a little easier to miss than words. It is labelled "Group settings" for screen readers and shows a tooltip on a laptop.
- If someone ends up in several groups, a group switcher is still missing. It would go in the menu, because it is for getting around.
