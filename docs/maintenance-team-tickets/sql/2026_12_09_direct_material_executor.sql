-- Expand-only migration before deploying direct IT material execution.
-- NULL means current named executor on the ticket; existing team rows are unchanged.
-- No data deletion, FK disabling, or synthetic team creation.
ALTER TABLE ticket_team_assignments MODIFY COLUMN teamId INT NULL;
