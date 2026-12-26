CREATE TABLE "connector_secret" (
	"connector_id" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_secret_connector_id_name_pk" PRIMARY KEY("connector_id","name")
);
