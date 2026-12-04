-- A known increase date with an unknown previous rent (from the rent check import). Never estimated.
ALTER TABLE "rate_history" ALTER COLUMN "old_rent" DROP NOT NULL;
