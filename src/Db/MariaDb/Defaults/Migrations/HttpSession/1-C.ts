import {MigrationInterface, QueryRunner} from 'typeorm';

/**
 * Create table http_session (DbSessionStore). `IF NOT EXISTS`: an app that created the same table with its own
 * migration can add this one safely.
 */
export class CreateTableHttpSession0000000000002 implements MigrationInterface {

    /**
     * Name
     */
    public name = 'CreateTableHttpSession0000000000002';

    /**
     * up
     * @param {QueryRunner} queryRunner
     */
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            'CREATE TABLE IF NOT EXISTS `http_session` (' +
            '`unid` CHAR(36) NOT NULL, ' +
            '`sid` VARCHAR(128) NOT NULL, ' +
            '`user_unid` CHAR(36) NOT NULL DEFAULT \'\', ' +
            '`data` TEXT NOT NULL, ' +
            '`expires_at` INT UNSIGNED NOT NULL DEFAULT 0, ' +
            'PRIMARY KEY (`unid`), ' +
            'UNIQUE INDEX `idx_http_session_sid` (`sid`), ' +
            'INDEX `idx_http_session_user` (`user_unid`), ' +
            'INDEX `idx_http_session_expires` (`expires_at`)) ' +
            'ENGINE = InnoDB DEFAULT CHARACTER SET = utf8mb4 COLLATE = utf8mb4_unicode_ci;'
        );
    }

    /**
     * down
     * @param {QueryRunner} queryRunner
     */
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable('http_session', true);
    }

}