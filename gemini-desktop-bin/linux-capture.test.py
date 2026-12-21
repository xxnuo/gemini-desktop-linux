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
                formats = capture.capture_caps(Gst.Caps.from_string('video/x-raw'))
                self.assertEqual(formats.get_size(), 2 if expected else 1)
                self.assertEqual(formats.get_structure(formats.get_size() - 1).to_string(), 'video/x-raw;')
                caps = formats.get_structure(0)
                self.assertEqual(caps.get_name(), 'video/x-raw')
                if expected:
                    self.assertEqual(caps.get_fraction('framerate'), (True, 0, 1))
                    self.assertEqual(caps.get_fraction('max-framerate'), (True, expected, 1))
                else:
                    self.assertEqual(caps.n_fields(), 0)

    @patch.object(capture, 'probe_dmabuf', side_effect=lambda: (None, Gst.Caps.new_empty()))
    def test_retry_only_before_first_frame(self, _probe):
        for setting, attempts in [('5', 2), ('0', 1)]:
            with self.subTest(setting=setting), patch.dict(os.environ, GEMINI_SCREEN_CAPTURE_MAX_FPS=setting):
                with patch.object(capture, 'stream_once', side_effect=capture.StartFailed('failed')) as start:
                    with self.assertRaises(capture.StartFailed):
                        capture.stream_selected('bus', '/session', 41, 1)
                    self.assertEqual(start.call_count, attempts)
                    self.assertEqual(start.call_args.args[:4], ('bus', '/session', 41, 1))
                    self.assertEqual(start.call_args.args[4].to_string(), 'video/x-raw')
                    self.assertIsNone(start.call_args.args[5])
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


class DmaBufTest(unittest.TestCase):
    @patch.dict(os.environ, GEMINI_SCREEN_CAPTURE_MAX_FPS='5')
    def test_retry_preserves_modifiers_until_import_fails(self):
        dma = Gst.Caps.from_string('video/x-raw(memory:DMABuf),format=DMA_DRM,'
                                   'drm-format=(string){XR24,XR24:0x0200000000000104}')
        importer = Gst.Pipeline.new(None)
        importer.set_state(Gst.State.READY)
        failures = [capture.StartFailed('timeout'), capture.ImportFailed('import failed'), None]
        with patch.object(capture, 'probe_dmabuf', return_value=(importer, dma.copy())), \
                patch.object(capture, 'stream_once', side_effect=failures) as start:
            capture.stream_selected('bus', '/session', 41, 1)
        first, retry, fallback = [call.args for call in start.call_args_list]
        for args in (first, retry, fallback):
            self.assertEqual(args[:4], ('bus', '/session', 41, 1))
        self.assertEqual(first[4].get_size(), 4)
        for i in (0, 1):
            self.assertEqual(first[4].get_structure(i).get_fraction('max-framerate'), (True, 5, 1))
        self.assertTrue(first[4].copy_nth(0).is_subset(dma))
        self.assertTrue(first[4].copy_nth(2).is_equal(dma))
        self.assertEqual(first[4].copy_nth(3).to_string(), 'video/x-raw')
        self.assertEqual(retry[4].get_size(), 2)
        self.assertTrue(retry[4].copy_nth(0).is_equal(dma))
        self.assertEqual(retry[4].copy_nth(1).to_string(), 'video/x-raw')
        self.assertEqual(fallback[4].to_string(), 'video/x-raw')
        self.assertIsNone(fallback[5])
        self.assertEqual(importer.get_state(0).state, Gst.State.NULL)

    def test_missing_gl_plugin_keeps_raw_capture(self):
        with patch.object(Gst, 'parse_launch', side_effect=capture.GLib.Error('missing glupload')):
            importer, caps = capture.probe_dmabuf()
        self.assertIsNone(importer)
        self.assertTrue(caps.is_empty())

    def test_failed_dmabuf_preview_is_a_start_failure(self):
        pipeline = Gst.parse_launch('fakesrc is-live=true sizetype=fixed sizemax=16 ! '
                                    'video/x-raw(memory:DMABuf),format=DMA_DRM,drm-format=XR24,'
                                    'width=2,height=2 ! fakesink name=latest sync=false')
        reader, writer = os.pipe()
        with os.fdopen(reader) as stdin, os.fdopen(writer, 'w'), patch('sys.stdin', stdin), \
                patch.object(capture, 'import_frame', side_effect=RuntimeError('bad modifier')) as load:
            with self.assertRaisesRegex(capture.ImportFailed, 'bad modifier'):
                capture.serve(pipeline, 1, timeout_ms=1000)
            load.assert_called_once()
        self.assertEqual(pipeline.get_state(0).state, Gst.State.NULL)


if __name__ == '__main__':
    unittest.main()
