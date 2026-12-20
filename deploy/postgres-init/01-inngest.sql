-- Runs once, the first time the Postgres volume is created.
-- The self-hosted Inngest server keeps its own state in a separate database.
CREATE DATABASE inngest;
