# SPDX-License-Identifier: MIT
"""One portal session per process. Only encode frames on explicit requests."""

import base64
import json
import os
import sys
import time

import gi

gi.require_version('Gst', '1.0')
gi.require_version('GstVideo', '1.0')
from gi.repository import Gio, GLib, Gst, GstVideo

DEST = 'org.freedesktop.portal.Desktop'
ROOT = '/org/freedesktop/portal/desktop'
CAST = 'org.freedesktop.portal.ScreenCast'
SESSION = 'org.freedesktop.portal.Session'


def request(bus, method, signature, *args, **options):
    token = 'gemini_' + os.urandom(12).hex()
    options['handle_token'] = GLib.Variant('s', token)
    sender = bus.get_unique_name()[1:].replace('.', '_')
    path = f'{ROOT}/request/{sender}/{token}'
    loop = GLib.MainLoop()
    response = []

    def receive(_bus, _sender, _path, _iface, _signal, params):
        response.extend(params.unpack())
        loop.quit()

    subscription = bus.signal_subscribe(DEST, 'org.freedesktop.portal.Request', 'Response',
                                        path, None, Gio.DBusSignalFlags.NONE, receive)
    try:
        bus.call_sync(DEST, ROOT, CAST, method, GLib.Variant(signature, (*args, options)),
                      None, Gio.DBusCallFlags.NONE, 10000, None)
        loop.run()
    finally:
        bus.signal_unsubscribe(subscription)
    code, result = response
    if code == 1:
        raise SystemExit(0)
    if code:
        raise RuntimeError(f'{method} failed ({code})')
    return result


class StartFailed(RuntimeError):
    """The pipeline failed before it produced a frame."""


class ImportFailed(StartFailed):
    """The first DMA-BUF could not be converted to a preview."""


def probe_dmabuf():
    # Ask the actual importer, with a GL context, which modifiers it can read.
    # The static DMA_DRM template alone gives pipewiresrc no modifiers to offer.
    pipeline = None
    try:
        pipeline = Gst.parse_launch(
            'appsrc name=input format=time ! glupload ! glcolorconvert ! '
            'video/x-raw(memory:GLMemory),format=RGBA ! '
            'appsink name=output sync=false async=false enable-last-sample=false')
        if pipeline.set_state(Gst.State.READY) == Gst.StateChangeReturn.FAILURE:
            raise StartFailed('Cannot initialize GStreamer GL')
        pad = pipeline.get_by_name('input').get_static_pad('src')
        caps = pad.peer_query_caps(Gst.Caps.from_string('video/x-raw(memory:DMABuf),format=DMA_DRM'))
        formats = Gst.Caps.new_empty()
        for i in range(caps.get_size()):
            if caps.get_structure(i).has_field('drm-format'):
                formats.append(caps.copy_nth(i))
        if formats.is_empty():
            raise StartFailed('No importable DRM formats')
        return pipeline, formats
    except (GLib.Error, StartFailed) as error:
        if pipeline is not None:
            pipeline.set_state(Gst.State.NULL)
        print(f'DMA-BUF unavailable: {error}. Using system memory.', file=sys.stderr)
        return None, Gst.Caps.new_empty()


def import_frame(importer, sample):
    if importer.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
        raise StartFailed('Cannot start DMA-BUF import')
    if importer.get_by_name('input').emit('push-sample', sample) == Gst.FlowReturn.OK:
        frame = importer.get_by_name('output').emit('try-pull-sample', 4 * Gst.SECOND)
        if frame is not None:
            return frame
    error = importer.get_bus().pop_filtered(Gst.MessageType.ERROR)
    reason = error.parse_error()[0] if error else sample.get_caps().to_string()
    raise ImportFailed(f'DMA-BUF import failed: {reason}')


def capture_caps(formats):
    try:
        fps = int(os.environ.get('GEMINI_SCREEN_CAPTURE_MAX_FPS', '5'))
    except ValueError:
        fps = 5
    if not 0 <= fps <= 2**31 - 1:
        fps = 5
    if not fps:
        return formats
    # Offer an unconstrained alternative in the same negotiation. Some fixed-rate
    # producers destroy their node if the initial format negotiation fails.
    rate = Gst.Caps.from_string(f'video/x-raw(ANY),framerate=0/1,max-framerate={fps}/1')
    limited = formats.intersect_full(rate, Gst.CapsIntersectMode.FIRST)
    limited.append(formats.copy())
    return limited


def select_source(bus, session):
    request(bus, 'SelectSources', '(oa{sv})', session,
            types=GLib.Variant('u', 3), multiple=GLib.Variant('b', False))
    streams = request(bus, 'Start', '(osa{sv})', session, '')['streams']
    if len(streams) != 1:
        raise RuntimeError('Expected exactly one portal source')
    node, props = streams[0]
    return node, props.get('source_type', 0)


def stream_once(bus, session, node, kind, caps, importer):
    reply, fds = bus.call_with_unix_fd_list_sync(
        DEST, ROOT, CAST, 'OpenPipeWireRemote', GLib.Variant('(oa{sv})', (session, {})),
        None, Gio.DBusCallFlags.NONE, 10000, None, None)
    fd = fds.get(reply.unpack()[0])
    try:
        pipeline = Gst.parse_launch(f'pipewiresrc fd={fd} path={node} ! capsfilter name=formats ! '
                                    'fakesink name=latest sync=false enable-last-sample=true')
        pipeline.get_by_name('formats').set_property('caps', caps)
        # After reconnecting, timestamps may still refer to the original stream.
        # Consume frames as they arrive instead of waiting for a playback clock.
        pipeline.use_clock(None)
        serve(pipeline, kind, importer=importer)
    finally:
        os.close(fd)


def stream_selected(bus, session, node, kind):
    importer, formats = probe_dmabuf()
    raw = Gst.Caps.from_string('video/x-raw')
    formats.append(raw.copy())
    caps = capture_caps(formats)
    try:
        # Only reopen the PipeWire remote. The portal selection stays valid.
        try:
            return stream_once(bus, session, node, kind, caps, importer)
        except StartFailed as error:
            if not caps.get_structure(0).has_field('max-framerate') or isinstance(error, ImportFailed):
                raise
            print(f'{error}. Retrying without a frame rate limit.', file=sys.stderr)
            return stream_once(bus, session, node, kind, formats, importer)
    except StartFailed as error:
        if importer is None:
            raise
        print(f'{error}. Retrying with system memory.', file=sys.stderr)
    finally:
        if importer is not None:
            importer.set_state(Gst.State.NULL)
    stream_once(bus, session, node, kind, raw, None)


def png(sample, limit, importer):
    # Keep the latest PipeWire buffer untouched until a preview or send request.
    deadline = time.monotonic_ns() + 4 * Gst.SECOND
    if sample.get_caps().get_features(0).contains('memory:DMABuf'):
        sample = import_frame(importer, sample)
    caps = sample.get_caps().get_structure(0)
    width, height = caps.get_value('width'), caps.get_value('height')
    scale = min(1, limit / max(width, height))
    target = Gst.Caps.from_string(f'image/png,width={max(1, round(width * scale))},'
                                  f'height={max(1, round(height * scale))}')
    encoded = GstVideo.video_convert_sample(sample, target, max(0, deadline - time.monotonic_ns()))
    buf = encoded.get_buffer()
    return 'data:image/png;base64,' + base64.b64encode(buf.extract_dup(0, buf.get_size())).decode('ascii')


def serve(pipeline, kind, timeout_ms=3000, importer=None):
    loop = GLib.MainLoop()
    sink = pipeline.get_by_name('latest')
    bus = pipeline.get_bus()
    bus.add_signal_watch()
    bus.connect('message::eos', lambda *_: loop.quit())
    failure = StartFailed('No initial PipeWire frame')

    def pipeline_error(_bus, message):
        nonlocal failure
        failure = StartFailed(str(message.parse_error()[0]))
        if started:
            print(failure, file=sys.stderr)
        loop.quit()

    bus.connect('message::error', pipeline_error)
    sources = []
    started = False
    cancelled = False

    def emit(sample, limit):
        print(json.dumps({'kind': kind, 'png': png(sample, limit, importer)}), flush=True)

    def read_command(*_):
        nonlocal cancelled
        if sys.stdin.readline() != 'frame\n':
            cancelled = True
            loop.quit()
            return False
        try:
            emit(sink.get_property('last-sample'), 2560)
        except Exception as error:
            print(error, file=sys.stderr)
            loop.quit()
        return True

    def first_frame():
        nonlocal started, failure
        sample = sink.get_property('last-sample')
        if sample is None:
            return True
        try:
            emit(sample, 320)
            started = True
        except Exception as error:
            if sample.get_caps().get_features(0).contains('memory:DMABuf'):
                failure = ImportFailed(str(error))
            else:
                failure = StartFailed(str(error))
            loop.quit()
        return False

    def deadline():
        if not started:
            loop.quit()
        return False

    try:
        if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            raise StartFailed('Cannot start PipeWire capture')
        sources.append(GLib.io_add_watch(sys.stdin, GLib.PRIORITY_DEFAULT,
                                         GLib.IO_IN | GLib.IO_HUP, read_command))
        sources.append(GLib.timeout_add(50, first_frame))
        sources.append(GLib.timeout_add(timeout_ms, deadline))
        loop.run()
        if not started and not cancelled:
            raise failure
    finally:
        for source_id in sources:
            source = loop.get_context().find_source_by_id(source_id)
            if source:
                source.destroy()
        pipeline.set_state(Gst.State.NULL)
        bus.remove_signal_watch()


def main():
    Gst.init(None)
    # EOF also releases the portal while waiting for the user to choose a source.
    watch = GLib.io_add_watch(sys.stdin, GLib.PRIORITY_DEFAULT, GLib.IO_HUP, lambda *_: os._exit(0))
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    session = request(bus, 'CreateSession', '(a{sv})', session_handle_token=GLib.Variant(
        's', 'gemini_' + os.urandom(12).hex()))['session_handle']
    bus.signal_subscribe(DEST, SESSION, 'Closed', session, None, Gio.DBusSignalFlags.NONE,
                         lambda *_: os._exit(0))
    try:
        node, kind = select_source(bus, session)
        GLib.source_remove(watch)
        stream_selected(bus, session, node, kind)
    finally:
        bus.call_sync(DEST, session, SESSION, 'Close', None, None, Gio.DBusCallFlags.NONE, 1000, None)


if __name__ == '__main__':
    main()
