-- Needs the pgvector extension (https://github.com/pgvector/pgvector) on the
-- database server. See docs/self-host.md, "Tìm code theo nghĩa".
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "code_chunk" (
	"id" text PRIMARY KEY NOT NULL,
	"repository_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"path" text NOT NULL,
	"blob_sha" text NOT NULL,
	"start_line" integer NOT NULL,
	"end_line" integer NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "code_chunk" ADD CONSTRAINT "code_chunk_repository_id_repository_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repository"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_chunk" ADD CONSTRAINT "code_chunk_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "code_chunk_repository_path_idx" ON "code_chunk" USING btree ("repository_id","path");--> statement-breakpoint
CREATE INDEX "code_chunk_embedding_idx" ON "code_chunk" USING hnsw ("embedding" vector_cosine_ops);