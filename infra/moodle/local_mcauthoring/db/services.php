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

/**
 * Web service functions. They join the official mobile service (the one the
 * Moodle Client server logs users in with), so each call runs as the teacher
 * who made it and Moodle checks that teacher's own capabilities.
 *
 * @package    local_mcauthoring
 * @copyright  2026 ENSPY Groupe 7
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$api = 'local_mcauthoring\external\api';
$mobile = [MOODLE_OFFICIAL_MOBILE_SERVICE];

$functions = [
    'local_mcauthoring_add_section' => [
        'classname' => $api, 'methodname' => 'add_section', 'type' => 'write', 'services' => $mobile,
        'description' => 'Add a section at the end of a course.',
        'capabilities' => 'moodle/course:update',
    ],
    'local_mcauthoring_rename_section' => [
        'classname' => $api, 'methodname' => 'rename_section', 'type' => 'write', 'services' => $mobile,
        'description' => 'Rename a course section.',
        'capabilities' => 'moodle/course:update',
    ],
    'local_mcauthoring_delete_section' => [
        'classname' => $api, 'methodname' => 'delete_section', 'type' => 'write', 'services' => $mobile,
        'description' => 'Delete a course section and its content (never the general section).',
        'capabilities' => 'moodle/course:update, moodle/course:manageactivities',
    ],
    'local_mcauthoring_add_module' => [
        'classname' => $api, 'methodname' => 'add_module', 'type' => 'write', 'services' => $mobile,
        'description' => 'Add a page, link, file (from a draft area) or text label to a course section.',
        'capabilities' => 'moodle/course:manageactivities',
    ],
    'local_mcauthoring_update_module' => [
        'classname' => $api, 'methodname' => 'update_module', 'type' => 'write', 'services' => $mobile,
        'description' => 'Rename an activity or resource, or show / hide it.',
        'capabilities' => 'moodle/course:manageactivities, moodle/course:activityvisibility',
    ],
    'local_mcauthoring_delete_module' => [
        'classname' => $api, 'methodname' => 'delete_module', 'type' => 'write', 'services' => $mobile,
        'description' => 'Delete an activity or resource.',
        'capabilities' => 'moodle/course:manageactivities',
    ],
    'local_mcauthoring_save_quiz' => [
        'classname' => $api, 'methodname' => 'save_quiz', 'type' => 'write', 'services' => $mobile,
        'description' => 'Create or update a quiz with its questions (multichoice, true/false, short answer, numerical).',
        'capabilities' => 'moodle/course:manageactivities, mod/quiz:addinstance, mod/quiz:manage, moodle/question:add',
    ],
    'local_mcauthoring_get_quiz' => [
        'classname' => $api, 'methodname' => 'get_quiz', 'type' => 'read', 'services' => $mobile,
        'description' => 'Read a quiz\'s settings and questions for editing.',
        'capabilities' => 'mod/quiz:manage',
    ],
    'local_mcauthoring_save_assign' => [
        'classname' => $api, 'methodname' => 'save_assign', 'type' => 'write', 'services' => $mobile,
        'description' => 'Create or update an assignment (online text and / or file submissions).',
        'capabilities' => 'moodle/course:manageactivities, mod/assign:addinstance',
    ],
    'local_mcauthoring_get_assign' => [
        'classname' => $api, 'methodname' => 'get_assign', 'type' => 'read', 'services' => $mobile,
        'description' => 'Read an assignment\'s settings for editing.',
        'capabilities' => 'moodle/course:manageactivities',
    ],
];
