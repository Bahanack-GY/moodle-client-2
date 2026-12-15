<?php
// Dev-only setup for the local Moodle container (docker-compose.yml).
//  1. Enables what Moodle Client needs: web services, the REST protocol, the
//     mobile web service, and webservice/rest:use for authenticated users
//     (the same things the admin UI does when you tick "Enable web services
//     for mobile devices").
//  2. Seeds FICTIONAL test users and courses so the team has a consistent
//     dataset. Idempotent: safe to run again.
//
// Run with:  pnpm moodle:setup
// NEVER run this against a real Moodle: it creates accounts with known passwords.

define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/clilib.php');
require_once($CFG->libdir . '/filelib.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->libdir . '/testing/generator/lib.php');

global $DB, $CFG;

if (empty($CFG->mc_dev_setup_allowed) && strpos($CFG->wwwroot, 'localhost') === false) {
    cli_error("Refusing to run: wwwroot is {$CFG->wwwroot}, not a localhost dev site.");
}

// ---------------------------------------------------------------- outgoing mail -> Mailpit (dev)
// Without a mail server, actions that email (e.g. enrolment welcome) fail.
set_config('smtphosts', 'mailpit:1025');
set_config('smtpsecure', '');
set_config('smtpuser', '');
set_config('smtppass', '');
set_config('noreplyaddress', 'noreply@localhost.invalid');
cli_writeln('Mail: SMTP -> mailpit:1025 (http://localhost:8025)');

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
cli_writeln('Web services: enabled (REST + moodle_mobile_app).');

// Restricted admin web service for the app's Superadmin console (M2). The
// mobile service deliberately excludes admin functions; this one exposes only
// what the console needs. Moodle still checks each function's capabilities,
// so only site administrators can actually use it.
$adminfunctions = [
    'core_webservice_get_site_info',
    'core_user_create_users',
    'core_user_get_users_by_field',
    'core_course_get_courses',
    'core_course_get_categories',
    'core_enrol_get_enrolled_users',
    'enrol_manual_enrol_users',
    // Courses & enrolments console: create a course, assign teachers, search people.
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
    cli_writeln('Admin web service created: moodle_client_admin');
}
foreach ($adminfunctions as $fn) {
    if (!$DB->record_exists('external_services_functions', ['externalserviceid' => $service->id, 'functionname' => $fn])) {
        $DB->insert_record('external_services_functions', (object) ['externalserviceid' => $service->id, 'functionname' => $fn]);
    }
}
// Moodle never issues admin tokens through login/token.php (by design). In
// production an administrator creates this token in Site administration >
// Server > Web services > Manage tokens, and the app's Superadmin pastes it in
// the console. For the dev container we create it here.
$admin = get_admin();
$tokentype = defined('EXTERNAL_TOKEN_PERMANENT') ? EXTERNAL_TOKEN_PERMANENT : 0;
if (!$DB->record_exists('external_tokens', ['externalserviceid' => $service->id, 'userid' => $admin->id, 'tokentype' => $tokentype])) {
    \core_external\util::generate_token($tokentype, $service, $admin->id, context_system::instance(), 0, '', 'Moodle Client server token (dev)');
    cli_writeln('Admin service token created for the dev admin (read it from mdl_external_tokens).');
}

// ---------------------------------------------------------------- seed data
// Some generators (e.g. mod_resource, which uploads a file) need a current user.
\core\session\manager::set_user(get_admin());
$gen = new testing_data_generator();

$users = [
    ['username' => 'prof.ngono',  'firstname' => 'Paul',    'lastname' => 'Ngono',  'password' => 'Prof_Dev_2026!'],
    ['username' => 'etu.mbarga',  'firstname' => 'Aïcha',   'lastname' => 'Mbarga', 'password' => 'Etu_Dev_2026!'],
    ['username' => 'etu.fotso',   'firstname' => 'Junior',  'lastname' => 'Fotso',  'password' => 'Etu_Dev_2026!'],
];
$ids = [];
foreach ($users as $u) {
    $existing = $DB->get_record('user', ['username' => $u['username'], 'deleted' => 0]);
    if ($existing) {
        $ids[$u['username']] = $existing->id;
        continue;
    }
    $created = $gen->create_user($u + ['email' => $u['username'] . '.dev@localhost.invalid', 'lang' => 'fr']);
    $ids[$u['username']] = $created->id;
    cli_writeln("User created: {$u['username']}");
}

$courses = [
    ['shortname' => 'IHM', 'fullname' => 'Interaction Homme-Machine', 'summary' => 'Conception centrée utilisateur, heuristiques de Nielsen, tests d’utilisabilité.'],
    ['shortname' => 'GL',  'fullname' => 'Génie Logiciel',            'summary' => 'Cycle de vie du logiciel, UML, tests et maintenance.'],
];
$modules = [
    ['url', ['section' => 1, 'name' => 'Les 10 heuristiques de Nielsen',
        'externalurl' => 'https://www.nngroup.com/articles/ten-usability-heuristics/']],
    ['resource', ['section' => 1, 'name' => 'Support de cours (PDF)']],
    ['page', ['section' => 2, 'name' => 'Consignes du projet',
        'content' => '<p>Travail en groupe de 4. Rendu final en semaine 12.</p>']],
    ['assign', ['section' => 2, 'name' => 'TP1 — Audit d’une interface',
        'intro' => 'Appliquez les heuristiques de Nielsen à une application de votre choix.',
        'duedate' => time() + 14 * DAYSECS, 'assignsubmission_onlinetext_enabled' => 1,
        'assignsubmission_file_enabled' => 1, 'assignsubmission_file_maxfiles' => 3]],
];
foreach ($courses as $c) {
    $course = $DB->get_record('course', ['shortname' => $c['shortname']]);
    if (!$course) {
        $course = $gen->create_course($c + ['numsections' => 3, 'startdate' => time() - 30 * DAYSECS]);
        cli_writeln("Course created: {$c['shortname']}");
    }
    // Idempotent per module (each mod table has course + name columns).
    foreach ($modules as [$modname, $fields]) {
        if (!$DB->record_exists($modname, ['course' => $course->id, 'name' => $fields['name']])) {
            $gen->create_module($modname, ['course' => $course->id] + $fields);
            cli_writeln("  {$c['shortname']}: added {$modname} \"{$fields['name']}\"");
        }
    }
    $gen->enrol_user($ids['prof.ngono'], $course->id, 'editingteacher');
    $gen->enrol_user($ids['etu.mbarga'], $course->id, 'student');
    $gen->enrol_user($ids['etu.fotso'], $course->id, 'student');
}
// ---------------------------------------------------------------- offline-capable quiz (ADR-006)
// Moodle 5: question banks live in mod_qbank instances, not at course level.
// Questions are saved through each qtype's save_question() (the editing form's
// API): the core_question test generator needs PHPUnit, absent from a real install.
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->libdir . '/questionlib.php');
$ihm = $DB->get_record('course', ['shortname' => 'IHM'], '*', MUST_EXIST);
$quizname = 'Quiz — Heuristiques de Nielsen';
if (!$DB->record_exists('quiz', ['course' => $ihm->id, 'name' => $quizname])) {
    $qbankrec = $DB->get_record('qbank', ['course' => $ihm->id, 'name' => 'Banque de questions IHM']);
    $qbankcmid = $qbankrec
        ? get_coursemodule_from_instance('qbank', $qbankrec->id, $ihm->id)->id
        : $gen->create_module('qbank', ['course' => $ihm->id, 'name' => 'Banque de questions IHM'])->cmid;
    $cat = question_get_default_category(context_module::instance($qbankcmid)->id, true);
    $html = fn(string $t) => ['text' => $t, 'format' => FORMAT_HTML];
    $ready = \core_question\local\bank\question_version_status::QUESTION_STATUS_READY;

    $tf = (object) ['category' => $cat->id, 'qtype' => 'truefalse', 'createdby' => $admin->id];
    $q1 = question_bank::get_qtype('truefalse')->save_question($tf, (object) [
        'category' => "{$cat->id},{$cat->contextid}", 'name' => 'Visibilité du système', 'status' => $ready,
        'questiontext' => $html('« Visibilité de l’état du système » fait partie des 10 heuristiques de Nielsen.'),
        'generalfeedback' => $html(''), 'defaultmark' => 1, 'penalty' => 1, 'correctanswer' => 1,
        'feedbacktrue' => $html(''), 'feedbackfalse' => $html(''), 'idnumber' => '',
    ]);
    $mc = (object) ['category' => $cat->id, 'qtype' => 'multichoice', 'createdby' => $admin->id];
    $q2 = question_bank::get_qtype('multichoice')->save_question($mc, (object) [
        'category' => "{$cat->id},{$cat->contextid}", 'name' => 'Prévention des erreurs', 'status' => $ready,
        'questiontext' => $html('Quelle heuristique vise à empêcher les erreurs avant qu’elles ne se produisent ?'),
        'generalfeedback' => $html(''), 'defaultmark' => 1, 'penalty' => 0.3333333, 'idnumber' => '',
        'single' => 1, 'shuffleanswers' => 0, 'answernumbering' => 'abc', 'showstandardinstruction' => 0,
        'answer' => [$html('Prévention des erreurs'), $html('Esthétique et design minimaliste'), $html('Aide et documentation')],
        'fraction' => ['1.0', '0.0', '0.0'],
        'feedback' => [$html(''), $html(''), $html('')],
        'correctfeedback' => $html(''), 'partiallycorrectfeedback' => $html(''), 'incorrectfeedback' => $html(''),
        'shownumcorrect' => 0,
    ]);
    $quiz = $gen->get_plugin_generator('mod_quiz')->create_instance([
        'course' => $ihm->id, 'name' => $quizname, 'intro' => 'Deux questions, utilisable hors ligne.',
        'allowofflineattempts' => 1, 'preferredbehaviour' => 'deferredfeedback',
        'questionsperpage' => 1, 'navmethod' => 'free', 'grade' => 10, 'sumgrades' => 2, 'attempts' => 0,
    ]);
    quiz_add_quiz_question($q1->id, $quiz, 1);
    quiz_add_quiz_question($q2->id, $quiz, 2);
    \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();
    cli_writeln("Quiz created: {$quizname} (offline attempts allowed)");
}

cli_writeln('Seed data: OK (prof.ngono teaches IHM + GL; etu.mbarga, etu.fotso are students).');
