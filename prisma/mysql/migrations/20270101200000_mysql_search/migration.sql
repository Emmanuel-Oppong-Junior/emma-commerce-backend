-- P12-D.6: the MySQL product search (ADR-0018 §8).

-- InnoDB compares full-text words with the column's collation, and utf8mb4_bin would make "samsung" miss "Samsung":
-- Product.searchText ignores case, like PostgreSQL's search vector. Its FULLTEXT index is rebuilt with it.
ALTER TABLE `Product` MODIFY `searchText` MEDIUMTEXT COLLATE utf8mb4_unicode_520_ci NULL;

-- Backfill, safe to re-run: the text of every product, built as the application builds it from then on
-- (src/products/search/mysql/search-text-sql.ts).
UPDATE `Product` p SET p.`searchText` = CONCAT_WS(' ',
    p.`name`,
    (SELECT b.`name` FROM `Brand` b WHERE b.`id` = p.`brandId`),
    (SELECT c.`name` FROM `Category` c WHERE c.`id` = p.`categoryId`),
    (SELECT s.`name` FROM `SubCategory` s WHERE s.`id` = p.`subcategoryId`),
    (SELECT JSON_ARRAYAGG(t.`name`) FROM `_ProductToTag` pt JOIN `Tag` t ON t.`id` = pt.`B` WHERE pt.`A` = p.`id`),
    p.`shortDescription`,
    p.`description`);
