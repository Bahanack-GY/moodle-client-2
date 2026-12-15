<?php
// Moodle Client: PRODUCTION setup of a Moodle site (bundled or existing).
//
// What the Moodle Client central server needs from Moodle, and nothing else:
//   1. web services + the REST protocol + the official mobile service
//      (moodle_mobile_app), which the server logs users in with
//      (same as ticking "Enable web services for mobile devices");
//   2. the webservice/rest:use capability for authenticated users;
//   3. a restricted "Moodle Client admin" service (moodle_client_admin) for the
//      app's Superadmin console. Moodle still checks each function's
//      capabilities, so only site administrators can use it.
//   4. optionally (--create-token), a token for that service, owned by the main
//      site administrator, printed once: paste it in the app's console
//      (Administration > Annonce et token du serveur).
//
// It creates NO users, NO courses and NO test data (infra/moodle/dev-setup.php
// does that, for dev containers only). Idempotent: safe to run again.
//
// Bundled Moodle (docker-compose.prod.yml, profile "moodle"): runs at every
// container start (deploy/moodle/90-moodle-client.sh). To get the token:
//   docker compose -f docker-compose.prod.yml exec moodle \
//     php /opt/moodle-client/moodle-client-setup.php --create-token
//
// Existing Moodle (on its own server), as the web server user:
//   sudo -u www-data php moodle-client-setup.php --config=/var/www/moodle/config.php --create-token

define('CLI_SCRIPT', true);

$configfile = '/var/www/html/config.php';
foreach (array_slice($argv, 1) as $arg) {
    if (strpos($arg, '--config=') === 0) {
        $configfile = substr($arg, strlen('--config='));
    }
}
if (!is_readable($configfile)) {
    fwrite(STDERR, "Moodle config.php not found at {$configfile} (use --config=/path/to/config.php)\n");
    exit(1);
}
require($configfile);
require_once($CFG->libdir . '/clilib.php');

list($options, $unrecognized) = cli_get_params(
    ['create-token' => false, 'config' => '', 'help' => false],
    ['h' => 'help']
);
if ($options['help']) {
    cli_writeln("Moodle Client production setup.\n  --config=PATH    Moodle config.php (default /var/www/html/config.php)\n  --create-token   create (once) and print the server token for the Superadmin console");
    exit(0);
}

global $DB, $CFG;

// ---------------------------------------------------------------- web services
set_config('enablewebservices', 1);
$protocols = array_filter(explode(',', (string) get_config('core', 'webserviceprotocols')));
if (!in_array('rest', $protocols)) {
    $protocols[] = 'rest';
    set_config('webserviceprotocols', implode(',', $protocols));
}
set_config('enablemobilewebservice', 1);
$DB->set_field('external_services', 'enabled', 1, ['shortname' => 'moodle_mobile_app']);
assign_capability('webservice/rest:use', CAP_ALLOW, $CFG->defaultuserroleid, context_system::instance()->id, true);
accesslib_clear_all_caches(true);
cli_writeln('[moodle-client] web services: REST + moodle_mobile_app enabled');

// ---------------------------------------------------------------- admin service (Superadmin console)
// Keep in sync with infra/moodle/dev-setup.php and apps/server/src/admin.
$adminfunctions = [
    'core_webservice_get_site_info',
    'core_user_create_users',
    'core_user_get_users_by_field',
    'core_course_get_courses',
    'core_course_get_categories',
    'core_enrol_get_enrolled_users',
    'enrol_manual_enrol_users',
    // ADR-012: create courses, remove members, search people.
    'core_course_create_courses',
    'enrol_manual_unenrol_users',
    'core_user_get_users',
];
$service = $DB->get_record('external_services', ['shortname' => 'moodle_client_admin']);
if (!$service) {
    $service = (object) [
        'name' => 'Moodle Client admin', 'shortname' => 'moodle_client_admin', 'enabled' => 1,
        'restrictedusers' => 0, 'requiredcapability' => '', 'component' => null,
        'downloadfiles' => 0, 'uploadfiles' => 0, 'timecreated' => time(), 'timemodified' => time(),
    ];
    $service->id = $DB->insert_record('external_services', $service);
    cli_writeln('[moodle-client] admin web service created: moodle_client_admin');
}
foreach ($adminfunctions as $fn) {
    if (!$DB->record_exists('external_functions', ['name' => $fn])) {
        cli_writeln("[moodle-client] WARNING: function {$fn} does not exist in this Moodle version");
        continue;
    }
    if (!$DB->record_exists('external_services_functions', ['externalserviceid' => $service->id, 'functionname' => $fn])) {
        $DB->insert_record('external_services_functions', (object) ['externalserviceid' => $service->id, 'functionname' => $fn]);
    }
}
cli_writeln('[moodle-client] admin web service: ' . count($adminfunctions) . ' functions');

// ---------------------------------------------------------------- optional: server token
if ($options['create-token']) {
    $admin = get_admin();
    $tokentype = defined('EXTERNAL_TOKEN_PERMANENT') ? EXTERNAL_TOKEN_PERMANENT : 0;
    $existing = $DB->get_record('external_tokens',
        ['externalserviceid' => $service->id, 'userid' => $admin->id, 'tokentype' => $tokentype], '*', IGNORE_MULTIPLE);
    if ($existing) {
        $token = $existing->token;
        cli_writeln('[moodle-client] a server token already exists for ' . $admin->username . ':');
    } else {
        $token = \core_external\util::generate_token($tokentype, $service, $admin->id, context_system::instance(),
            0, '', 'Moodle Client server token');
        cli_writeln('[moodle-client] server token created for ' . $admin->username . ':');
    }
    cli_writeln($token);
    cli_writeln('Paste it in Moodle Client > Administration > Annonce et token du serveur (sign in as a superadmin).');
}
