<?php
// This file is part of Moodle - https://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

namespace local_mcauthoring\external;

use context_course;
use context_module;
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use core_question\local\bank\question_version_status;
use moodle_exception;
use question_bank;
use stdClass;

/**
 * Authoring functions for the Moodle Client app.
 *
 * Everything goes through Moodle's own APIs (create_module(), course format
 * actions, each question type's save_question(), quiz_add_quiz_question()),
 * exactly like the editing forms do, and checks the caller's capabilities in
 * the course / activity context. No capability is granted by this plugin.
 *
 * @package    local_mcauthoring
 * @copyright  2026 ENSPY Groupe 7
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class api extends external_api {

    /** Content types add_module() creates. */
    const MODULES = ['page', 'url', 'resource', 'label'];

    /** Question types save_quiz() creates. */
    const QTYPES = ['multichoice', 'truefalse', 'shortanswer', 'numerical'];

    // ------------------------------------------------------------------ sections

    /**
     * Parameters of add_section.
     * @return external_function_parameters
     */
    public static function add_section_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course id'),
            'name' => new external_value(PARAM_TEXT, 'Section name'),
        ]);
    }

    /**
     * Add a section at the end of the course.
     *
     * @param int $courseid
     * @param string $name
     * @return array
     */
    public static function add_section(int $courseid, string $name): array {
        global $CFG;
        require_once($CFG->dirroot . '/course/lib.php');
        $params = self::validate_parameters(self::add_section_parameters(), ['courseid' => $courseid, 'name' => $name]);
        $course = get_course($params['courseid']);
        $context = context_course::instance($course->id);
        self::validate_context($context);
        require_capability('moodle/course:update', $context);

        $actions = \core_courseformat\formatactions::section($course);
        $section = $actions->create();
        $info = get_fast_modinfo($course->id)->get_section_info_by_id($section->id);
        $actions->update($info, ['name' => trim($params['name'])]);
        return ['sectionid' => (int) $section->id, 'section' => (int) $section->section];
    }

    /**
     * Returns of add_section.
     * @return external_single_structure
     */
    public static function add_section_returns(): external_single_structure {
        return new external_single_structure([
            'sectionid' => new external_value(PARAM_INT, 'Section id'),
            'section' => new external_value(PARAM_INT, 'Section number in the course'),
        ]);
    }

    /**
     * Parameters of rename_section.
     * @return external_function_parameters
     */
    public static function rename_section_parameters(): external_function_parameters {
        return new external_function_parameters([
            'sectionid' => new external_value(PARAM_INT, 'Section id'),
            'name' => new external_value(PARAM_TEXT, 'New name'),
        ]);
    }

    /**
     * Rename a section.
     *
     * @param int $sectionid
     * @param string $name
     * @return array
     */
    public static function rename_section(int $sectionid, string $name): array {
        global $DB;
        $params = self::validate_parameters(self::rename_section_parameters(), ['sectionid' => $sectionid, 'name' => $name]);
        $record = $DB->get_record('course_sections', ['id' => $params['sectionid']], '*', MUST_EXIST);
        $course = get_course($record->course);
        $context = context_course::instance($course->id);
        self::validate_context($context);
        require_capability('moodle/course:update', $context);
        $info = get_fast_modinfo($course->id)->get_section_info_by_id($record->id);
        \core_courseformat\formatactions::section($course)->update($info, ['name' => trim($params['name'])]);
        return ['status' => true];
    }

    /**
     * Returns of rename_section.
     * @return external_single_structure
     */
    public static function rename_section_returns(): external_single_structure {
        return new external_single_structure(['status' => new external_value(PARAM_BOOL, 'Done')]);
    }

    /**
     * Parameters of delete_section.
     * @return external_function_parameters
     */
    public static function delete_section_parameters(): external_function_parameters {
        return new external_function_parameters([
            'sectionid' => new external_value(PARAM_INT, 'Section id'),
        ]);
    }

    /**
     * Delete a section and everything in it (never the general section 0).
     *
     * @param int $sectionid
     * @return array
     */
    public static function delete_section(int $sectionid): array {
        global $DB;
        $params = self::validate_parameters(self::delete_section_parameters(), ['sectionid' => $sectionid]);
        $record = $DB->get_record('course_sections', ['id' => $params['sectionid']], '*', MUST_EXIST);
        $course = get_course($record->course);
        $context = context_course::instance($course->id);
        self::validate_context($context);
        require_capability('moodle/course:update', $context);
        require_capability('moodle/course:manageactivities', $context);
        if ((int) $record->section === 0) {
            throw new \moodle_exception('cannotdeletesection0', 'local_mcauthoring');
        }
        $info = get_fast_modinfo($course->id)->get_section_info_by_id($record->id);
        \core_courseformat\formatactions::section($course)->delete($info, true);
        return ['status' => true];
    }

    /**
     * Returns of delete_section.
     * @return external_single_structure
     */
    public static function delete_section_returns(): external_single_structure {
        return new external_single_structure(['status' => new external_value(PARAM_BOOL, 'Done')]);
    }

    // ------------------------------------------------------------------ modules

    /**
     * Parameters of add_module.
     * @return external_function_parameters
     */
    public static function add_module_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course id'),
            'section' => new external_value(PARAM_INT, 'Section number'),
            'modname' => new external_value(PARAM_ALPHA, 'page | url | resource | label'),
            'name' => new external_value(PARAM_TEXT, 'Name (ignored for a label)', VALUE_DEFAULT, ''),
            'intro' => new external_value(PARAM_RAW, 'Description (HTML); the text of a label', VALUE_DEFAULT, ''),
            'content' => new external_value(PARAM_RAW, 'Page content (HTML)', VALUE_DEFAULT, ''),
            'externalurl' => new external_value(PARAM_RAW_TRIMMED, 'Link target (url)', VALUE_DEFAULT, ''),
            'draftitemid' => new external_value(PARAM_INT, 'Draft area with the file (resource)', VALUE_DEFAULT, 0),
            'visible' => new external_value(PARAM_BOOL, 'Visible to students', VALUE_DEFAULT, true),
        ]);
    }

    /**
     * Add a page, link, file or text label to a section.
     *
     * @param int $courseid
     * @param int $section
     * @param string $modname
     * @param string $name
     * @param string $intro
     * @param string $content
     * @param string $externalurl
     * @param int $draftitemid
     * @param bool $visible
     * @return array
     */
    public static function add_module(int $courseid, int $section, string $modname, string $name = '', string $intro = '',
            string $content = '', string $externalurl = '', int $draftitemid = 0, bool $visible = true): array {
        global $CFG;
        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/course/modlib.php');
        require_once($CFG->libdir . '/resourcelib.php');
        $p = self::validate_parameters(self::add_module_parameters(), compact(
            'courseid', 'section', 'modname', 'name', 'intro', 'content', 'externalurl', 'draftitemid', 'visible'));
        if (!in_array($p['modname'], self::MODULES, true)) {
            throw new moodle_exception('unsupportedmodule', 'local_mcauthoring', '', $p['modname']);
        }
        $course = get_course($p['courseid']);
        $context = context_course::instance($course->id);
        self::validate_context($context);
        require_capability('moodle/course:manageactivities', $context);

        $mi = self::moduleinfo($course, $p['modname'], $p['section'], $p['visible'], $p['name'], $p['intro']);
        switch ($p['modname']) {
            case 'page':
                $mi->content = $p['content'];
                $mi->contentformat = FORMAT_HTML;
                $mi->display = RESOURCELIB_DISPLAY_AUTO;
                $mi->printintro = 0;
                $mi->printlastmodified = 1;
                break;
            case 'url':
                $mi->externalurl = $p['externalurl'];
                $mi->display = RESOURCELIB_DISPLAY_AUTO;
                $mi->printintro = 0;
                break;
            case 'resource':
                $mi->files = $p['draftitemid'];
                $mi->display = RESOURCELIB_DISPLAY_AUTO;
                $mi->printintro = 0;
                $mi->showsize = 1;
                $mi->showtype = 1;
                $mi->showdate = 0;
                $mi->filterfiles = 0;
                break;
            case 'label':
                // A label is its text: Moodle derives the name from it.
                $mi->name = '';
                $mi->showdescription = 1;
                break;
        }
        // create_module() checks moodle/course:manageactivities and mod/<x>:addinstance.
        $mi = create_module($mi);
        return ['cmid' => (int) $mi->coursemodule, 'instance' => (int) $mi->instance];
    }

    /**
     * Returns of add_module.
     * @return external_single_structure
     */
    public static function add_module_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'instance' => new external_value(PARAM_INT, 'Instance id'),
        ]);
    }

    /**
     * Parameters of update_module.
     * @return external_function_parameters
     */
    public static function update_module_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'name' => new external_value(PARAM_TEXT, 'New name; empty = unchanged', VALUE_DEFAULT, ''),
            'visible' => new external_value(PARAM_INT, '1 show, 0 hide, -1 unchanged', VALUE_DEFAULT, -1),
        ]);
    }

    /**
     * Rename and/or show / hide an activity or resource.
     *
     * @param int $cmid
     * @param string $name
     * @param int $visible
     * @return array
     */
    public static function update_module(int $cmid, string $name = '', int $visible = -1): array {
        $p = self::validate_parameters(self::update_module_parameters(), compact('cmid', 'name', 'visible'));
        $cm = get_coursemodule_from_id('', $p['cmid'], 0, false, MUST_EXIST);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('moodle/course:manageactivities', $context);
        $actions = \core_courseformat\formatactions::cm($cm->course);
        if (trim($p['name']) !== '') {
            $actions->rename($cm->id, trim($p['name']));
        }
        if ($p['visible'] === 0 || $p['visible'] === 1) {
            require_capability('moodle/course:activityvisibility', $context);
            $actions->set_visibility($cm->id, $p['visible']);
        }
        return ['status' => true];
    }

    /**
     * Returns of update_module.
     * @return external_single_structure
     */
    public static function update_module_returns(): external_single_structure {
        return new external_single_structure(['status' => new external_value(PARAM_BOOL, 'Done')]);
    }

    /**
     * Parameters of delete_module.
     * @return external_function_parameters
     */
    public static function delete_module_parameters(): external_function_parameters {
        return new external_function_parameters(['cmid' => new external_value(PARAM_INT, 'Course module id')]);
    }

    /**
     * Delete an activity or resource (the recycle bin, when enabled, keeps a copy).
     *
     * @param int $cmid
     * @return array
     */
    public static function delete_module(int $cmid): array {
        $p = self::validate_parameters(self::delete_module_parameters(), ['cmid' => $cmid]);
        $cm = get_coursemodule_from_id('', $p['cmid'], 0, false, MUST_EXIST);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('moodle/course:manageactivities', $context);
        \core_courseformat\formatactions::cm($cm->course)->delete($cm->id);
        return ['status' => true];
    }

    /**
     * Returns of delete_module.
     * @return external_single_structure
     */
    public static function delete_module_returns(): external_single_structure {
        return new external_single_structure(['status' => new external_value(PARAM_BOOL, 'Done')]);
    }

    // ------------------------------------------------------------------ quizzes

    /**
     * One question, as save_quiz() takes it and get_quiz() returns it.
     * @param bool $forinput
     * @return external_single_structure
     */
    private static function question_structure(bool $forinput): external_single_structure {
        $opt = fn($type, $desc, $default) => $forinput
            ? new external_value($type, $desc, VALUE_DEFAULT, $default)
            : new external_value($type, $desc);
        return new external_single_structure([
            'qtype' => new external_value(PARAM_ALPHA, 'multichoice | truefalse | shortanswer | numerical'),
            'text' => new external_value(PARAM_RAW, 'Question text (HTML)'),
            'mark' => new external_value(PARAM_FLOAT, 'Default mark'),
            'single' => $opt(PARAM_BOOL, 'multichoice: one answer only', true),
            'trueiscorrect' => $opt(PARAM_BOOL, 'truefalse: "true" is the right answer', true),
            'answers' => new external_multiple_structure(new external_single_structure([
                'text' => new external_value(PARAM_RAW, 'Answer (HTML for multichoice, plain otherwise)'),
                'fraction' => new external_value(PARAM_FLOAT, 'Grade fraction, -1..1'),
                'tolerance' => $opt(PARAM_FLOAT, 'numerical: accepted error', 0),
            ]), 'Answers', $forinput ? VALUE_DEFAULT : VALUE_REQUIRED, []),
        ]);
    }

    /**
     * Parameters of save_quiz.
     * @return external_function_parameters
     */
    public static function save_quiz_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course id'),
            'section' => new external_value(PARAM_INT, 'Section number (new quiz)', VALUE_DEFAULT, 0),
            'cmid' => new external_value(PARAM_INT, 'Existing quiz course module; 0 = create', VALUE_DEFAULT, 0),
            'name' => new external_value(PARAM_TEXT, 'Quiz name'),
            'intro' => new external_value(PARAM_RAW, 'Description (HTML)', VALUE_DEFAULT, ''),
            'timeopen' => new external_value(PARAM_INT, 'Opens (unix time, 0 = always)', VALUE_DEFAULT, 0),
            'timeclose' => new external_value(PARAM_INT, 'Closes (unix time, 0 = never)', VALUE_DEFAULT, 0),
            'timelimit' => new external_value(PARAM_INT, 'Time limit in seconds (0 = none)', VALUE_DEFAULT, 0),
            'attempts' => new external_value(PARAM_INT, 'Attempts allowed (0 = unlimited)', VALUE_DEFAULT, 0),
            'grade' => new external_value(PARAM_FLOAT, 'Maximum grade', VALUE_DEFAULT, 20),
            'visible' => new external_value(PARAM_BOOL, 'Visible to students', VALUE_DEFAULT, true),
            'replacequestions' => new external_value(PARAM_BOOL, 'Replace the questions with the list below', VALUE_DEFAULT, true),
            'questions' => new external_multiple_structure(self::question_structure(true), 'Questions, in order', VALUE_DEFAULT, []),
        ]);
    }

    /**
     * Create or update a quiz and (re)place its questions, one per page.
     *
     * Quizzes without a time limit allow offline attempts in the Moodle Client
     * desktop app (deferred feedback, free navigation).
     *
     * @param int $courseid
     * @param int $section
     * @param int $cmid
     * @param string $name
     * @param string $intro
     * @param int $timeopen
     * @param int $timeclose
     * @param int $timelimit
     * @param int $attempts
     * @param float $grade
     * @param bool $visible
     * @param bool $replacequestions
     * @param array $questions
     * @return array
     */
    public static function save_quiz(int $courseid, int $section = 0, int $cmid = 0, string $name = '', string $intro = '',
            int $timeopen = 0, int $timeclose = 0, int $timelimit = 0, int $attempts = 0, float $grade = 20,
            bool $visible = true, bool $replacequestions = true, array $questions = []): array {
        global $CFG, $DB;
        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/course/modlib.php');
        require_once($CFG->dirroot . '/mod/quiz/lib.php');
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        require_once($CFG->libdir . '/questionlib.php');
        $p = self::validate_parameters(self::save_quiz_parameters(), compact('courseid', 'section', 'cmid', 'name', 'intro',
            'timeopen', 'timeclose', 'timelimit', 'attempts', 'grade', 'visible', 'replacequestions', 'questions'));
        $course = get_course($p['courseid']);
        $coursecontext = context_course::instance($course->id);
        self::validate_context($coursecontext);
        require_capability('moodle/course:manageactivities', $coursecontext);
        foreach ($p['questions'] as $i => $q) {
            if (!in_array($q['qtype'], self::QTYPES, true) || trim($q['text']) === '') {
                throw new moodle_exception('invalidquestion', 'local_mcauthoring', '', $i + 1);
            }
        }
        $offline = $p['timelimit'] == 0 ? 1 : 0;

        if (empty($p['cmid'])) {
            $mi = self::moduleinfo($course, 'quiz', $p['section'], $p['visible'], $p['name'], $p['intro']);
            foreach (self::quiz_defaults() as $k => $v) {
                $mi->$k = $v;
            }
            $mi->timeopen = $p['timeopen'];
            $mi->timeclose = $p['timeclose'];
            $mi->timelimit = $p['timelimit'];
            $mi->attempts = $p['attempts'];
            $mi->grade = $p['grade'];
            $mi->allowofflineattempts = $offline;
            $mi = create_module($mi);
            $cm = get_coursemodule_from_id('quiz', $mi->coursemodule, 0, false, MUST_EXIST);
        } else {
            $cm = get_coursemodule_from_id('quiz', $p['cmid'], $course->id, false, MUST_EXIST);
            $context = context_module::instance($cm->id);
            require_capability('mod/quiz:manage', $context);
            $quiz = $DB->get_record('quiz', ['id' => $cm->instance], '*', MUST_EXIST);
            $oldgrade = (float) $quiz->grade;
            $quiz->name = $p['name'];
            $quiz->intro = $p['intro'];
            $quiz->introformat = FORMAT_HTML;
            $quiz->timeopen = $p['timeopen'];
            $quiz->timeclose = $p['timeclose'];
            $quiz->timelimit = $p['timelimit'];
            $quiz->attempts = $p['attempts'];
            $quiz->allowofflineattempts = $offline;
            $quiz->timemodified = time();
            $DB->update_record('quiz', $quiz);
            if (abs($oldgrade - $p['grade']) > 0.00001) {
                \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->update_quiz_maximum_grade($p['grade']);
            }
            $quiz = $DB->get_record('quiz', ['id' => $cm->instance], '*', MUST_EXIST);
            $quiz->coursemodule = $cm->id;
            $quiz->cmidnumber = $cm->idnumber;
            quiz_update_events($quiz);
            quiz_grade_item_update($quiz);
            if ((bool) $cm->visible !== (bool) $p['visible']) {
                require_capability('moodle/course:activityvisibility', $context);
                \core_courseformat\formatactions::cm($course->id)->set_visibility($cm->id, $p['visible'] ? 1 : 0);
            }
            rebuild_course_cache($course->id, true);
        }

        $quiz = $DB->get_record('quiz', ['id' => $cm->instance], '*', MUST_EXIST);
        $quiz->cmid = $cm->id;
        $quiz->coursemodule = $cm->id;
        if ($p['replacequestions']) {
            self::replace_questions($quiz, $cm, $p['questions']);
        }
        return ['cmid' => (int) $cm->id, 'quizid' => (int) $quiz->id];
    }

    /**
     * Returns of save_quiz.
     * @return external_single_structure
     */
    public static function save_quiz_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'quizid' => new external_value(PARAM_INT, 'Quiz id'),
        ]);
    }

    /**
     * Parameters of get_quiz.
     * @return external_function_parameters
     */
    public static function get_quiz_parameters(): external_function_parameters {
        return new external_function_parameters(['cmid' => new external_value(PARAM_INT, 'Quiz course module id')]);
    }

    /**
     * A quiz's settings and questions, for editing.
     *
     * @param int $cmid
     * @return array
     */
    public static function get_quiz(int $cmid): array {
        global $CFG, $DB;
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        require_once($CFG->libdir . '/questionlib.php');
        $p = self::validate_parameters(self::get_quiz_parameters(), ['cmid' => $cmid]);
        $cm = get_coursemodule_from_id('quiz', $p['cmid'], 0, false, MUST_EXIST);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('mod/quiz:manage', $context);
        $quiz = $DB->get_record('quiz', ['id' => $cm->instance], '*', MUST_EXIST);

        $questions = [];
        $slots = \mod_quiz\quiz_settings::create($quiz->id)->get_structure()->get_slots();
        usort($slots, fn($a, $b) => $a->slot <=> $b->slot);
        foreach ($slots as $slot) {
            if (empty($slot->questionid)) {
                continue; // Random question slots are not editable here.
            }
            $q = question_bank::load_question_data($slot->questionid);
            $answers = [];
            foreach ($q->options->answers ?? [] as $a) {
                $answers[] = ['text' => (string) $a->answer, 'fraction' => (float) $a->fraction,
                    'tolerance' => (float) ($a->tolerance ?? 0)];
            }
            $trueiscorrect = true;
            if ($q->qtype === 'truefalse' && isset($q->options->trueanswer, $q->options->answers[$q->options->trueanswer])) {
                $trueiscorrect = (float) $q->options->answers[$q->options->trueanswer]->fraction > 0.5;
            }
            $questions[] = [
                'qtype' => $q->qtype,
                'text' => (string) $q->questiontext,
                'mark' => (float) $slot->maxmark,
                'single' => (bool) ($q->options->single ?? true),
                'trueiscorrect' => $trueiscorrect,
                'answers' => $answers,
            ];
        }
        return [
            'cmid' => (int) $cm->id, 'quizid' => (int) $quiz->id, 'name' => $quiz->name, 'intro' => (string) $quiz->intro,
            'timeopen' => (int) $quiz->timeopen, 'timeclose' => (int) $quiz->timeclose, 'timelimit' => (int) $quiz->timelimit,
            'attempts' => (int) $quiz->attempts, 'grade' => (float) $quiz->grade, 'visible' => (bool) $cm->visible,
            'hasattempts' => (bool) quiz_has_attempts($quiz->id), 'questions' => $questions,
        ];
    }

    /**
     * Returns of get_quiz.
     * @return external_single_structure
     */
    public static function get_quiz_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'quizid' => new external_value(PARAM_INT, 'Quiz id'),
            'name' => new external_value(PARAM_TEXT, 'Name'),
            'intro' => new external_value(PARAM_RAW, 'Description (HTML)'),
            'timeopen' => new external_value(PARAM_INT, 'Opens'),
            'timeclose' => new external_value(PARAM_INT, 'Closes'),
            'timelimit' => new external_value(PARAM_INT, 'Time limit (s)'),
            'attempts' => new external_value(PARAM_INT, 'Attempts allowed'),
            'grade' => new external_value(PARAM_FLOAT, 'Maximum grade'),
            'visible' => new external_value(PARAM_BOOL, 'Visible to students'),
            'hasattempts' => new external_value(PARAM_BOOL, 'Students have attempted it (questions locked)'),
            'questions' => new external_multiple_structure(self::question_structure(false)),
        ]);
    }

    // ------------------------------------------------------------------ internals

    /**
     * The fields create_module() needs for any module.
     *
     * @param stdClass $course
     * @param string $modname
     * @param int $section
     * @param bool $visible
     * @param string $name
     * @param string $intro
     * @return stdClass
     */
    private static function moduleinfo(stdClass $course, string $modname, int $section, bool $visible, string $name,
            string $intro): stdClass {
        global $DB;
        $mi = new stdClass();
        $mi->modulename = $modname;
        $mi->module = $DB->get_field('modules', 'id', ['name' => $modname], MUST_EXIST);
        $mi->course = $course->id;
        $mi->section = $section;
        $mi->visible = $visible ? 1 : 0;
        $mi->visibleoncoursepage = 1;
        $mi->name = trim($name);
        $mi->introeditor = ['text' => $intro, 'format' => FORMAT_HTML, 'itemid' => 0];
        $mi->showdescription = 0;
        $mi->cmidnumber = '';
        $mi->groupmode = 0;
        $mi->groupingid = 0;
        $mi->availability = null;
        $mi->completion = 0;
        $mi->completionview = 0;
        $mi->completionexpected = 0;
        $mi->completionpassgrade = 0;
        $mi->completiongradeitemnumber = null;
        return $mi;
    }

    /**
     * Quiz settings the editing form would send (same as mod_quiz's generator):
     * deferred feedback, one question per page, free navigation, reviews open.
     *
     * @return array
     */
    private static function quiz_defaults(): array {
        $d = [
            'preferredbehaviour' => 'deferredfeedback', 'attemptonlast' => 0, 'grademethod' => QUIZ_GRADEHIGHEST,
            'decimalpoints' => 2, 'questiondecimalpoints' => -1, 'questionsperpage' => 1, 'shuffleanswers' => 1,
            'sumgrades' => 0, 'overduehandling' => 'autosubmit', 'graceperiod' => 86400, 'quizpassword' => '',
            'subnet' => '', 'browsersecurity' => '', 'delay1' => 0, 'delay2' => 0, 'showuserpicture' => 0,
            'showblocks' => 0, 'navmethod' => QUIZ_NAVMETHOD_FREE, 'timecreated' => time(), 'timemodified' => time(),
        ];
        foreach (['attempt', 'correctness', 'maxmarks', 'marks', 'specificfeedback', 'generalfeedback', 'rightanswer',
                'overallfeedback'] as $item) {
            foreach (['during', 'immediately', 'open', 'closed'] as $when) {
                $d[$item . $when] = ($item === 'overallfeedback' && $when === 'during') ? 0 : 1;
            }
        }
        return $d;
    }

    /**
     * Remove the quiz's questions and add the given ones, one per page.
     *
     * @param stdClass $quiz
     * @param stdClass $cm
     * @param array $questions
     */
    private static function replace_questions(stdClass $quiz, stdClass $cm, array $questions): void {
        global $USER;
        $context = context_module::instance($cm->id);
        require_capability('mod/quiz:manage', $context);
        if (quiz_has_attempts($quiz->id)) {
            throw new moodle_exception('quizhasattempts', 'local_mcauthoring');
        }
        $old = [];
        while (true) {
            $slots = \mod_quiz\quiz_settings::create($quiz->id)->get_structure()->get_slots();
            if (!$slots) {
                break;
            }
            $last = null;
            foreach ($slots as $s) {
                if ($last === null || $s->slot > $last->slot) {
                    $last = $s;
                }
            }
            if (!empty($last->questionid)) {
                $old[] = (int) $last->questionid;
            }
            \mod_quiz\quiz_settings::create($quiz->id)->get_structure()->remove_slot($last->slot);
        }
        // Questions only this quiz used go too (they live in the quiz's own bank).
        foreach ($old as $qid) {
            if (!questions_in_use([$qid])) {
                question_delete_question($qid);
            }
        }

        if ($questions) {
            require_capability('moodle/question:add', $context);
            $category = question_get_default_category($context->id, true);
            foreach (array_values($questions) as $i => $q) {
                $saved = self::save_question($category, $q, $USER->id);
                quiz_add_quiz_question($saved->id, $quiz, $i + 1, $q['mark']);
            }
        }
        \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();
    }

    /**
     * Save one question through its question type (what the editing form does).
     *
     * @param stdClass $category
     * @param array $q
     * @param int $userid
     * @return stdClass the saved question
     */
    private static function save_question(stdClass $category, array $q, int $userid): stdClass {
        $html = fn(string $t) => ['text' => $t, 'format' => FORMAT_HTML];
        $plain = trim(html_entity_decode(strip_tags($q['text']), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        $name = \core_text::substr($plain === '' ? get_string('question') : $plain, 0, 60);
        $form = (object) [
            'category' => "{$category->id},{$category->contextid}", 'name' => $name, 'idnumber' => '',
            'questiontext' => $html($q['text']), 'generalfeedback' => $html(''), 'defaultmark' => $q['mark'],
            'status' => question_version_status::QUESTION_STATUS_READY, 'penalty' => 0.3333333,
        ];
        $answers = array_values($q['answers'] ?? []);
        switch ($q['qtype']) {
            case 'truefalse':
                $form->penalty = 1;
                $form->correctanswer = $q['trueiscorrect'] ? 1 : 0;
                $form->feedbacktrue = $html('');
                $form->feedbackfalse = $html('');
                break;
            case 'multichoice':
                $form->single = $q['single'] ? 1 : 0;
                $form->shuffleanswers = 0;
                $form->answernumbering = 'abc';
                $form->showstandardinstruction = 0;
                $form->shownumcorrect = $q['single'] ? 0 : 1;
                $form->answer = array_map(fn($a) => $html($a['text']), $answers);
                $form->fraction = array_map(fn($a) => (string) $a['fraction'], $answers);
                $form->feedback = array_map(fn() => $html(''), $answers);
                $form->correctfeedback = $html('');
                $form->partiallycorrectfeedback = $html('');
                $form->incorrectfeedback = $html('');
                break;
            case 'shortanswer':
                $form->usecase = 0;
                $form->answer = array_map(fn($a) => $a['text'], $answers);
                $form->fraction = array_map(fn($a) => (string) $a['fraction'], $answers);
                $form->feedback = array_map(fn() => $html(''), $answers);
                break;
            case 'numerical':
                $form->answer = array_map(fn($a) => $a['text'], $answers);
                $form->tolerance = array_map(fn($a) => $a['tolerance'] ?? 0, $answers);
                $form->fraction = array_map(fn($a) => (string) $a['fraction'], $answers);
                $form->feedback = array_map(fn() => $html(''), $answers);
                // No units.
                $form->unitrole = '3';
                $form->unitpenalty = 0.1;
                $form->unitgradingtypes = '1';
                $form->unitsleft = '0';
                $form->nounits = 1;
                $form->multiplier = ['1.0'];
                $form->unit = [''];
                break;
        }
        $question = (object) ['category' => $category->id, 'qtype' => $q['qtype'], 'createdby' => $userid];
        return question_bank::get_qtype($q['qtype'])->save_question($question, $form);
    }
}
