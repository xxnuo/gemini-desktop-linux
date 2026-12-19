# SPDX-License-Identifier: MIT
import importlib.util
import os
import unittest
from pathlib import Path
from unittest.mock import patch

import gi

gi.require_version('Gst', '1.0')
from gi.repository import Gst

spec = importlib.util.spec_from_file_location('capture', Path(__file__).with_name('linux-capture.py'))
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)
Gst.init(None)


class FrameRateTest(unittest.TestCase):
    def test_variable_rate_caps(self):
        for setting, expected in [(None, 5), ('2', 2), ('30', 30), ('0', 0),
                                  ('-1', 5), ('invalid', 5), ('2147483648', 5)]:
            with self.subTest(setting=setting), patch.dict(os.environ):
                if setting is None:
                    os.environ.pop('GEMINI_SCREEN_CAPTURE_MAX_FPS', None)
                else:
                    os.environ['GEMINI_SCREEN_CAPTURE_MAX_FPS'] = setting
                formats = Gst.Caps.from_string(capture.capture_caps())
                self.assertEqual(formats.get_size(), 2 if expected else 1)
                self.assertEqual(formats.get_structure(formats.get_size() - 1).to_string(), 'video/x-raw;')
                caps = formats.get_structure(0)
                self.assertEqual(caps.get_name(), 'video/x-raw')
                if expected:
                    self.assertEqual(caps.get_fraction('framerate'), (True, 0, 1))
                    self.assertEqual(caps.get_fraction('max-framerate'), (True, expected, 1))
                else:
                    self.assertEqual(caps.n_fields(), 0)

    def test_retry_only_before_first_frame(self):
        for setting, attempts in [('5', 2), ('0', 1)]:
            with self.subTest(setting=setting), patch.dict(os.environ, GEMINI_SCREEN_CAPTURE_MAX_FPS=setting):
                with patch.object(capture, 'stream_once', side_effect=capture.StartFailed('failed')) as start:
                    with self.assertRaises(capture.StartFailed):
                        capture.stream_selected('bus', '/session', 41, 1)
                    self.assertEqual(start.call_count, attempts)
                    self.assertEqual(start.call_args.args, ('bus', '/session', 41, 1, 'video/x-raw'))
        with patch.object(capture, 'stream_once', return_value=None) as start:
            capture.stream_selected('bus', '/session', 41, 1)
            self.assertEqual(start.call_count, 1)

    def test_silent_source_and_negotiation_error_stop_the_pipeline(self):
        for source in ['appsrc is-live=true', 'videotestsrc ! identity error-after=1']:
            with self.subTest(source=source):
                pipeline = Gst.parse_launch(source + ' ! fakesink name=latest sync=false')
                reader, writer = os.pipe()
                with os.fdopen(reader) as stdin, os.fdopen(writer, 'w'), patch('sys.stdin', stdin):
                    with self.assertRaises(capture.StartFailed):
                        capture.serve(pipeline, 1, timeout_ms=150)
                self.assertEqual(pipeline.get_state(0).state, Gst.State.NULL)


if __name__ == '__main__':
    unittest.main()
