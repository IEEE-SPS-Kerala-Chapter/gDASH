-- Ground operations, part 3: messages from staff.
--
-- Volunteers (and every other staff member) can message the control room
-- (admins and super-admins), their own committee, or reply to whoever sent
-- them an alert. A message is an ordinary notification of kind 'message',
-- written by the server (service role) after the server action has checked
-- that the sender may reach those people (app/actions/messages.ts).
--
-- audience: a short label of who an alert or message was addressed to
-- ("Control room", "Food committee", "Reply"), shown to recipients.

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('test', 'help', 'nap', 'announcement', 'system', 'message'));

alter table notifications add column if not exists audience text
  check (audience is null or char_length(audience) <= 80);
