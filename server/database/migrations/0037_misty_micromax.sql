CREATE TABLE "project_invite_reservation" (
	"invite_id" uuid NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_invite_reservation_pk" PRIMARY KEY("invite_id","email")
);
--> statement-breakpoint
ALTER TABLE "project_invite_reservation" ADD CONSTRAINT "project_invite_reservation_invite_id_project_invite_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."project_invite"("id") ON DELETE cascade ON UPDATE no action;