export class CreateTableHttpSession0000000000002 {
    name = 'CreateTableHttpSession0000000000002';
    async up(queryRunner) {
        await queryRunner.query('CREATE TABLE IF NOT EXISTS `http_session` (' +
            '`unid` CHAR(36) NOT NULL, ' +
            '`sid` VARCHAR(128) NOT NULL, ' +
            '`user_unid` CHAR(36) NOT NULL DEFAULT \'\', ' +
            '`data` TEXT NOT NULL, ' +
            '`expires_at` INT UNSIGNED NOT NULL DEFAULT 0, ' +
            'PRIMARY KEY (`unid`), ' +
            'UNIQUE INDEX `idx_http_session_sid` (`sid`), ' +
            'INDEX `idx_http_session_user` (`user_unid`), ' +
            'INDEX `idx_http_session_expires` (`expires_at`)) ' +
            'ENGINE = InnoDB DEFAULT CHARACTER SET = utf8mb4 COLLATE = utf8mb4_unicode_ci;');
    }
    async down(queryRunner) {
        await queryRunner.dropTable('http_session', true);
    }
}
//# sourceMappingURL=1-C.js.map