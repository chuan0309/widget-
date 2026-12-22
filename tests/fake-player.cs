// CI only: a program named Spotify.exe that publishes a "now playing" session, so both helpers
// can be tested on title, art and buttons without the real Spotify. Prints the buttons it receives.
using System;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using Windows.Media;
using Windows.Media.Playback;
using Windows.Storage.Streams;

static class FakePlayer {
  static void Main() {
    var player = new MediaPlayer();
    player.CommandManager.IsEnabled = false;
    var c = player.SystemMediaTransportControls;
    c.IsEnabled = c.IsPlayEnabled = c.IsPauseEnabled = c.IsNextEnabled = true;
    c.IsPreviousEnabled = false;
    c.ButtonPressed += (s, e) => { Console.WriteLine("button " + e.Button); Console.Out.Flush(); };
    var u = c.DisplayUpdater;
    u.Type = MediaPlaybackType.Music;
    u.MusicProperties.Title = "\u5468\u6770\u502b \"\u6674\u5929\" \\ <&>";
    u.MusicProperties.Artist = "\u6e2c\u8a66\u6b4c\u624b";
    u.MusicProperties.AlbumTitle = "\u8449\u60e0\u7f8e";
    var png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
    var st = new InMemoryRandomAccessStream();
    st.WriteAsync(png.AsBuffer()).AsTask().Wait();
    st.Seek(0);
    u.Thumbnail = RandomAccessStreamReference.CreateFromStream(st);
    u.Update();
    c.UpdateTimelineProperties(new SystemMediaTransportControlsTimelineProperties {
      StartTime = TimeSpan.Zero, EndTime = TimeSpan.FromSeconds(269.4), Position = TimeSpan.FromSeconds(12.34) });
    c.PlaybackStatus = MediaPlaybackStatus.Playing;
    Console.WriteLine("ready"); Console.Out.Flush();
    Thread.Sleep(60000);
  }
}
