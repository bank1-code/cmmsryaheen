-- REVIEW ARTIFACT. NOT executed. Irreversible DDL; restore requires backup.
-- Refuse unless every listed old table is empty, no remaining FK from retained tables,
-- and deployed code no longer reads or writes them. Do not disable FK checks.
DROP TABLE `pmv2_material_usages`;
DROP TABLE `pmv2_material_purchase_links`;
DROP TABLE `pmv2_request_reminders`;
DROP TABLE `pmv2_material_request_items`;
DROP TABLE `pmv2_visit_members`;
DROP TABLE `pmv2_task_ticket_links`;
DROP TABLE `pmv2_material_requests`;
DROP TABLE `pmv2_item_actions`;
DROP TABLE `pmv2_alert_deliveries`;
DROP TABLE `pmv2_visits`;
DROP TABLE `pmv2_task_items`;
DROP TABLE `ticket_team_return_links`;
DROP TABLE `pmv2_tasks`;
DROP TABLE `pmv2_simplified_plan_revisions`;
DROP TABLE `ticket_team_supply_links`;
DROP TABLE `ticket_team_delivery_links`;
DROP TABLE `pmv2_simplified_plans`;
DROP TABLE `pmv2_program_targets`;
DROP TABLE `ticket_team_operations`;
DROP TABLE `ticket_team_material_needs`;
DROP TABLE `ticket_team_actions`;
DROP TABLE `pmv2_unified_team_links`;
DROP TABLE `pmv2_team_members`;
DROP TABLE `pmv2_simplified_item_modes`;
DROP TABLE `pmv2_programs`;
DROP TABLE `pmv2_daily_report_reviews`;
DROP TABLE `ticket_team_assignments`;
DROP TABLE `pmv2_teams`;
DROP TABLE `pmv2_checklist_items`;
DROP TABLE `maintenance_team_members`;
DROP TABLE `pmv2_specialties`;
DROP TABLE `pmv2_sla_rules`;
DROP TABLE `pmv2_checklists`;
DROP TABLE `maintenance_teams`;
