-- Schema for Fibre Closeout module inside BO/ad (Z.com MySQL / MariaDB)
-- All tables are prefixed with fibre_ to avoid colliding with BO/ad's existing system_settings table.
-- Safe to run multiple times (idempotent CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS fibre_work_meta (
  `k` VARCHAR(64) NOT NULL,
  `v` BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (`k`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO fibre_work_meta (`k`, `v`) VALUES ('revision', 0);

CREATE TABLE IF NOT EXISTS fibre_work_records (
  `table_name` VARCHAR(16) NOT NULL,
  `id` VARCHAR(128) NOT NULL,
  `sort_index` INT NOT NULL DEFAULT 0,
  `rev` INT NOT NULL DEFAULT 0,
  `updated_at` VARCHAR(64) NULL,
  `data` LONGTEXT NOT NULL,
  PRIMARY KEY (`table_name`, `id`),
  INDEX `idx_fibre_work_records_table_sort` (`table_name`, `sort_index`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fibre_work_files (
  `id` VARCHAR(128) NOT NULL,
  `mime` VARCHAR(128) NOT NULL,
  `size` INT NOT NULL,
  `content` LONGBLOB NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fibre_system_settings (
  `id` VARCHAR(32) NOT NULL,
  `payload` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fibre_line_admins (
  `id` VARCHAR(64) NOT NULL,
  `display_name` VARCHAR(255) NULL,
  `requested_at` BIGINT NOT NULL,
  `approved_at` BIGINT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fibre_line_groups (
  `id` VARCHAR(64) NOT NULL,
  `data` LONGTEXT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fibre_owner_login_attempts (
  `bucket` VARCHAR(128) NOT NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `window_start` BIGINT NOT NULL,
  PRIMARY KEY (`bucket`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
