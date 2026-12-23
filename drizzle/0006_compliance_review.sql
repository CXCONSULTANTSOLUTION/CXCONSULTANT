-- Follow the knowledge base's 合规复核 mark for products that were already imported (kept only as a note until now).
UPDATE "products" SET "status" = 'compliance_review' WHERE "status" = 'active' AND "notes" LIKE '%知识库状态: 合规复核%';
