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


class PortalTest(unittest.TestCase):
    def test_cancel_when_portal_already_removed_session(self):
        with patch.object(capture.Gio, 'bus_get_sync') as connect, \
                patch.object(capture, 'request', return_value={'session_handle': '/session'}), \
                patch.object(capture, 'select_source', side_effect=SystemExit(0)), \
                patch.object(capture.GLib, 'io_add_watch'):
            close = connect.return_value.call_sync
            for name in ('UnknownMethod', 'UnknownObject', 'AccessDenied'):
                close.side_effect = capture.Gio.DBusError.new_for_dbus_error(
                    'org.freedesktop.DBus.Error.' + name, name)
                if name == 'AccessDenied':
                    with self.assertRaises(capture.GLib.Error):
                        capture.main()
                else:
                    with self.assertRaises(SystemExit) as cancelled:
                        capture.main()
                    self.assertEqual(cancelled.exception.code, 0)
            self.assertEqual(close.call_count, 3)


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
    @unittest.skipUnless(hasattr(capture.GstVideo, 'video_dma_drm_fourcc_from_string'), 'needs DMA_DRM')
    def test_filter_amd_dcc_and_prefer_tiled_per_format(self):
        prefix = 'video/x-raw(memory:DMABuf),format=DMA_DRM,drm-format='
        caps = Gst.Caps.from_string(
            prefix + '(string){XR24,XR24:0x020000001866bb04,XR24:0x0200000018601b04};' +
            prefix + '(string){AR24:0x0200000018601b04,AR24,AR24:0x020000001866bb04};' +
            prefix + '(string){AB24,AB24:0x0100000000002000}')
        expected = Gst.Caps.from_string(prefix + '(string){XR24:0x0200000018601b04,'
                                        'AR24:0x0200000018601b04,AB24,AB24:0x0100000000002000}')
        self.assertTrue(capture.dmabuf_formats(caps).is_equal(expected))
        dcc = Gst.Caps.from_string(prefix + 'XR24:0x020000001866bb04')
        self.assertTrue(capture.dmabuf_formats(dcc).is_empty())

    @unittest.skipUnless(hasattr(capture.GstVideo, 'video_dma_drm_fourcc_from_string'), 'needs DMA_DRM')
    def test_linear_plane_must_fit_before_upload(self):
        video = capture.GstVideo
        caps = Gst.Caps.from_string('video/x-raw(memory:DMABuf),format=DMA_DRM,drm-format=XR24,'
                                    'width=3,height=2')
        for size in (1, 35, 36):
            with self.subTest(size=size):
                buf = Gst.Buffer.new_allocate(None, size, None)
                video.buffer_add_video_meta_full(buf, 0, video.VideoFormat.BGRX, 3, 2, 1,
                                                 [4, 0, 0, 0], [16, 0, 0, 0])
                sample = Gst.Sample.new(buf, caps, None, None)
                if size == 36:
                    capture.check_linear_frame(sample)
                else:
                    with self.assertRaisesRegex(capture.ImportFailed, 'Incomplete linear'):
                        capture.import_frame(None, sample)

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
