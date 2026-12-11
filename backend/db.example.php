<?php
/**
 * Database Connection Template (copy to `db.php` and fill in your credentials)
 *
 * Uses PDO with prepared statements (`ATTR_EMULATE_PREPARES => false`) and
 * strict exception reporting so SQL errors are caught cleanly by `canvas_api.php`.
 */

$host    = 'localhost';
$db      = 'your_database_name';
$user    = 'your_database_user';
$pass    = 'your_database_password';
$charset = 'utf8mb4';

$dsn = "mysql:host=$host;dbname=$db;charset=$charset";
$options = [
    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES   => false,
];

try {
    $pdo = new PDO($dsn, $user, $pass, $options);
} catch (\PDOException $e) {
    throw new \PDOException($e->getMessage(), (int) $e->getCode());
}
