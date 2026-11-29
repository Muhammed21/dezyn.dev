ALTER TABLE "project" ADD COLUMN "code_repository_url" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "code_repository_full_name" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "code_repository_path" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "code_repository_branch" text;--> statement-breakpoint
-- Un propriétaire ou un éditeur renseigne, modifie ou retire le dépôt de code d'un projet : l'app ne modifie que ces quatre colonnes du projet (ADR 0063 §1).
GRANT UPDATE ("code_repository_url", "code_repository_full_name", "code_repository_path", "code_repository_branch") ON "project" TO app;
