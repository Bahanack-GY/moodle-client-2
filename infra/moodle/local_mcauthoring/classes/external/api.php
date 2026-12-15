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

    // ------------------------------------------------------------------ assignments

    /**
     * Parameters of save_assign.
     * @return external_function_parameters
     */
    public static function save_assign_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course id'),
            'section' => new external_value(PARAM_INT, 'Section number (new assignment)', VALUE_DEFAULT, 0),
            'cmid' => new external_value(PARAM_INT, 'Existing assignment course module; 0 = create', VALUE_DEFAULT, 0),
            'name' => new external_value(PARAM_TEXT, 'Assignment name'),
            'intro' => new external_value(PARAM_RAW, 'Instructions (HTML)', VALUE_DEFAULT, ''),
            'visible' => new external_value(PARAM_BOOL, 'Visible to students', VALUE_DEFAULT, true),
            'allowsubmissionsfromdate' => new external_value(PARAM_INT, 'Submissions open (unix time, 0 = now)', VALUE_DEFAULT, 0),
            'duedate' => new external_value(PARAM_INT, 'Due (unix time, 0 = none)', VALUE_DEFAULT, 0),
            'cutoffdate' => new external_value(PARAM_INT, 'No submissions after (unix time, 0 = none)', VALUE_DEFAULT, 0),
            'gradingduedate' => new external_value(PARAM_INT, 'Grading reminder (unix time, 0 = none)', VALUE_DEFAULT, 0),
            'grade' => new external_value(PARAM_FLOAT, 'Maximum grade (points)', VALUE_DEFAULT, 20),
            'onlinetext' => new external_value(PARAM_BOOL, 'Online text submissions', VALUE_DEFAULT, true),
            'file' => new external_value(PARAM_BOOL, 'File submissions', VALUE_DEFAULT, false),
            'maxfiles' => new external_value(PARAM_INT, 'File submissions: maximum number of files', VALUE_DEFAULT, 1),
            'maxbytes' => new external_value(PARAM_INT, 'File submissions: maximum size per file (0 = course limit)',
                VALUE_DEFAULT, 0),
        ]);
    }

    /**
     * Create or update an assignment (mod_assign) through create_module() / update_moduleinfo(),
     * as the editing form does. Online text and / or file submissions; every other setting
     * keeps mod_assign's defaults on creation (drafts on, no statement, no groups, one attempt,
     * feedback comments) and its current value on update.
     *
     * @param int $courseid
     * @param int $section
     * @param int $cmid
     * @param string $name
     * @param string $intro
     * @param bool $visible
     * @param int $allowsubmissionsfromdate
     * @param int $duedate
     * @param int $cutoffdate
     * @param int $gradingduedate
     * @param float $grade
     * @param bool $onlinetext
     * @param bool $file
     * @param int $maxfiles
     * @param int $maxbytes
     * @return array
     */
    public static function save_assign(int $courseid, int $section = 0, int $cmid = 0, string $name = '', string $intro = '',
            bool $visible = true, int $allowsubmissionsfromdate = 0, int $duedate = 0, int $cutoffdate = 0,
            int $gradingduedate = 0, float $grade = 20, bool $onlinetext = true, bool $file = false, int $maxfiles = 1,
            int $maxbytes = 0): array {
        global $CFG;
        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/course/modlib.php');
        require_once($CFG->dirroot . '/mod/assign/locallib.php');
        $p = self::validate_parameters(self::save_assign_parameters(), compact('courseid', 'section', 'cmid', 'name', 'intro',
            'visible', 'allowsubmissionsfromdate', 'duedate', 'cutoffdate', 'gradingduedate', 'grade', 'onlinetext', 'file',
            'maxfiles', 'maxbytes'));
        $course = get_course($p['courseid']);
        $coursecontext = context_course::instance($course->id);
        self::validate_context($coursecontext);
        require_capability('moodle/course:manageactivities', $coursecontext);

        // The editing form's checks.
        $p['name'] = trim($p['name']);
        if ($p['name'] === '') {
            throw new moodle_exception('invalidassignname', 'local_mcauthoring');
        }
        if (!$p['onlinetext'] && !$p['file']) {
            throw new moodle_exception('nosubmissiontype', 'local_mcauthoring');
        }
        $from = $p['allowsubmissionsfromdate'];
        $due = $p['duedate'];
        $cutoff = $p['cutoffdate'];
        $gradingdue = $p['gradingduedate'];
        if (($from && $due && $due <= $from) || ($cutoff && $due && $cutoff < $due) || ($cutoff && $from && $cutoff < $from)
                || ($gradingdue && $due && $gradingdue < $due) || ($gradingdue && $from && $gradingdue < $from)
                || min($from, $due, $cutoff, $gradingdue) < 0) {
            throw new moodle_exception('invalidassigndates', 'local_mcauthoring');
        }
        $gradepointmax = (int) ($CFG->gradepointmax ?? 100);
        if ($p['grade'] <= 0 || $p['grade'] > $gradepointmax) {
            throw new moodle_exception('invalidassigngrade', 'local_mcauthoring', '', $gradepointmax);
        }
        $sitemaxfiles = (int) (get_config('assignsubmission_file', 'maxfiles') ?: 20);
        if ($p['file'] && ($p['maxfiles'] < 1 || $p['maxfiles'] > $sitemaxfiles)) {
            throw new moodle_exception('invalidmaxfiles', 'local_mcauthoring', '', $sitemaxfiles);
        }
        // Never above what the course allows (0 = the course limit).
        $limit = get_max_upload_file_size($CFG->maxbytes, $course->maxbytes);
        $bytes = max(0, $p['maxbytes']);
        if ($limit > 0 && $bytes > $limit) {
            $bytes = 0;
        }

        if (empty($p['cmid'])) {
            $mi = self::moduleinfo($course, 'assign', $p['section'], $p['visible'], $p['name'], $p['intro']);
            foreach (self::assign_defaults() as $k => $v) {
                $mi->$k = $v;
            }
            // Feedback plugins as the site enables them by default (comments, files, PDF annotation...).
            foreach (\core_component::get_plugin_list('assignfeedback') as $plugin => $unused) {
                $mi->{"assignfeedback_{$plugin}_enabled"} = (int) get_config("assignfeedback_{$plugin}", 'default');
            }
            $mi->assignsubmission_comments_enabled = 1;
            $mi->assignsubmission_onlinetext_wordlimit_enabled = 0;
            $mi->assignsubmission_onlinetext_wordlimit = 0;
            $mi->assignsubmission_file_filetypes = '';
        } else {
            $cm = get_coursemodule_from_id('assign', $p['cmid'], $course->id, false, MUST_EXIST);
            $context = context_module::instance($cm->id);
            require_capability('moodle/course:manageactivities', $context);
            // Everything the form would show, then our changes on top.
            [$cm, , , $mi] = get_moduleinfo_data($cm, $course);
            $assign = new \assign($context, $cm, $course);
            foreach (array_merge($assign->get_submission_plugins(), $assign->get_feedback_plugins()) as $plugin) {
                $mi->{$plugin->get_subtype() . '_' . $plugin->get_type() . '_enabled'} = $plugin->is_enabled() ? 1 : 0;
            }
            $onlinetextplugin = $assign->get_submission_plugin_by_type('onlinetext');
            $mi->assignsubmission_onlinetext_wordlimit_enabled = (int) $onlinetextplugin->get_config('wordlimitenabled');
            $mi->assignsubmission_onlinetext_wordlimit = (int) $onlinetextplugin->get_config('wordlimit');
            $mi->assignsubmission_file_filetypes = (string) $assign->get_submission_plugin_by_type('file')->get_config('filetypeslist');
            $commentsplugin = $assign->get_feedback_plugin_by_type('comments');
            $mi->assignfeedback_comments_commentinline = $commentsplugin ? (int) $commentsplugin->get_config('commentinline') : 0;
            $mi->name = $p['name'];
            $mi->introeditor['text'] = $p['intro'];
            $mi->introeditor['format'] = FORMAT_HTML;
            $mi->visible = $p['visible'] ? 1 : 0;
        }
        $mi->allowsubmissionsfromdate = $from;
        $mi->duedate = $due;
        $mi->cutoffdate = $cutoff;
        $mi->gradingduedate = $gradingdue;
        $mi->grade = $p['grade'];
        $mi->assignsubmission_onlinetext_enabled = $p['onlinetext'] ? 1 : 0;
        $mi->assignsubmission_file_enabled = $p['file'] ? 1 : 0;
        $mi->assignsubmission_file_maxfiles = $p['file'] ? $p['maxfiles'] : max(1, $p['maxfiles']);
        $mi->assignsubmission_file_maxsizebytes = $bytes;

        if (empty($p['cmid'])) {
            // create_module() checks moodle/course:manageactivities and mod/assign:addinstance.
            $mi = create_module($mi);
            $cmid = (int) $mi->coursemodule;
            $instance = (int) $mi->instance;
        } else {
            update_moduleinfo($cm, $mi, $course);
            $cmid = (int) $cm->id;
            $instance = (int) $cm->instance;
        }
        return ['cmid' => $cmid, 'assignid' => $instance];
    }

    /**
     * Returns of save_assign.
     * @return external_single_structure
     */
    public static function save_assign_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'assignid' => new external_value(PARAM_INT, 'Assignment id'),
        ]);
    }

    /**
     * Parameters of get_assign.
     * @return external_function_parameters
     */
    public static function get_assign_parameters(): external_function_parameters {
        return new external_function_parameters(['cmid' => new external_value(PARAM_INT, 'Assignment course module id')]);
    }

    /**
     * An assignment's settings, for editing.
     *
     * @param int $cmid
     * @return array
     */
    public static function get_assign(int $cmid): array {
        global $CFG, $DB;
        require_once($CFG->dirroot . '/mod/assign/locallib.php');
        $p = self::validate_parameters(self::get_assign_parameters(), ['cmid' => $cmid]);
        $cm = get_coursemodule_from_id('assign', $p['cmid'], 0, false, MUST_EXIST);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('moodle/course:manageactivities', $context);
        $course = get_course($cm->course);
        $assign = new \assign($context, $cm, $course);
        $a = $assign->get_instance();
        $onlinetext = $assign->get_submission_plugin_by_type('onlinetext');
        $file = $assign->get_submission_plugin_by_type('file');
        $submitted = $DB->record_exists_select('assign_submission',
            "assignment = :id AND status = :status AND latest = 1", ['id' => $a->id, 'status' => ASSIGN_SUBMISSION_STATUS_SUBMITTED]);
        return [
            'cmid' => (int) $cm->id,
            'assignid' => (int) $a->id,
            'name' => $a->name,
            'intro' => (string) $a->intro,
            'section' => (int) $DB->get_field('course_sections', 'section', ['id' => $cm->section]),
            'visible' => (bool) $cm->visible,
            'allowsubmissionsfromdate' => (int) $a->allowsubmissionsfromdate,
            'duedate' => (int) $a->duedate,
            'cutoffdate' => (int) $a->cutoffdate,
            'gradingduedate' => (int) $a->gradingduedate,
            'grade' => (float) $a->grade,
            'onlinetext' => (bool) ($onlinetext && $onlinetext->is_enabled()),
            'file' => (bool) ($file && $file->is_enabled()),
            'maxfiles' => (int) ($file ? $file->get_config('maxfilesubmissions') : 1) ?: 1,
            'maxbytes' => (int) ($file ? $file->get_config('maxsubmissionsizebytes') : 0),
            'hassubmissions' => $submitted,
        ];
    }

    /**
     * Returns of get_assign.
     * @return external_single_structure
     */
    public static function get_assign_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'assignid' => new external_value(PARAM_INT, 'Assignment id'),
            'name' => new external_value(PARAM_TEXT, 'Name'),
            'intro' => new external_value(PARAM_RAW, 'Instructions (HTML)'),
            'section' => new external_value(PARAM_INT, 'Section number'),
            'visible' => new external_value(PARAM_BOOL, 'Visible to students'),
            'allowsubmissionsfromdate' => new external_value(PARAM_INT, 'Submissions open (0 = now)'),
            'duedate' => new external_value(PARAM_INT, 'Due (0 = none)'),
            'cutoffdate' => new external_value(PARAM_INT, 'Cut-off (0 = none)'),
            'gradingduedate' => new external_value(PARAM_INT, 'Grading reminder (0 = none)'),
            'grade' => new external_value(PARAM_FLOAT, 'Maximum grade (negative = scale, 0 = no grade)'),
            'onlinetext' => new external_value(PARAM_BOOL, 'Online text submissions'),
            'file' => new external_value(PARAM_BOOL, 'File submissions'),
            'maxfiles' => new external_value(PARAM_INT, 'Maximum number of files'),
            'maxbytes' => new external_value(PARAM_INT, 'Maximum size per file (0 = course limit)'),
            'hassubmissions' => new external_value(PARAM_BOOL, 'Students have submitted work'),
        ]);
    }

    // ------------------------------------------------------------------ internals

    /**
     * Assignment settings the editing form would send by default (as mod_assign's generator):
     * drafts, no submission statement, no group submission, no blind marking or workflow,
     * one attempt, student notifications on.
     *
     * @return array
     */
    private static function assign_defaults(): array {
        return [
            'alwaysshowdescription' => 1, 'submissiondrafts' => 1, 'requiresubmissionstatement' => 0,
            'sendnotifications' => 0, 'sendlatenotifications' => 0, 'sendstudentnotifications' => 1,
            'teamsubmission' => 0, 'requireallteammemberssubmit' => 0, 'teamsubmissiongroupingid' => 0,
            'preventsubmissionnotingroup' => 0, 'blindmarking' => 0, 'hidegrader' => 0,
            'attemptreopenmethod' => ASSIGN_ATTEMPT_REOPEN_METHOD_UNTILPASS, 'maxattempts' => 1,
            'markingworkflow' => 0, 'markingallocation' => 0, 'markinganonymous' => 0,
            'markercount' => 1, 'optionalmarkercount' => 0, 'activityformat' => FORMAT_HTML,
            'timelimit' => 0, 'submissionattachments' => 0, 'completionsubmit' => 0, 'gradepenalty' => 0,
        ];
    }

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
