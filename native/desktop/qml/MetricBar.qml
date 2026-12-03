import QtQuick

Rectangle {
    id: track
    required property real percent
    required property color fillColor
    implicitHeight: 9
    implicitWidth: 30
    radius: 4
    color: "#1b2028"
    Rectangle {
        width: track.width * Math.max(0, Math.min(100, track.percent)) / 100
        height: track.height
        radius: track.radius
        color: track.fillColor
    }
}
